import os from "node:os";
import path from "node:path";
import migrations from "../dist/server/migrations.js";
import { openDatabase } from "../sqlite.mjs";

const SQLITE_PATH = path.join(os.tmpdir(), "dineflow.sqlite");
let cachedDbPromise = null;

function encodeArg(v) {
  if (v === null || v === undefined) return { type: "null" };
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return { type: "null" };
    return Number.isInteger(v)
      ? { type: "integer", value: String(v) }
      : { type: "float", value: String(v) };
  }
  if (typeof v === "boolean") return { type: "integer", value: v ? "1" : "0" };
  if (typeof v === "bigint") return { type: "integer", value: String(v) };
  return { type: "text", value: String(v) };
}

function decodeCell(cell) {
  if (!cell || cell.type === "null") return null;
  if (cell.type === "integer" || cell.type === "float") return Number(cell.value);
  if (cell.type === "blob") return cell.base64 ?? null;
  return cell.value ?? null;
}

function normalizeTursoUrl(raw) {
  const normalized = raw.trim().replace(/^libsql:\/\//i, "https://");
  const parsed = new URL(normalized);
  if (!["https:", "http:"].includes(parsed.protocol)) {
    throw Error("Unsupported TURSO_DATABASE_URL protocol.");
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

function mapExecuteResult(result) {
  const cols = result?.cols || [];
  const rows = (result?.rows || []).map((row) => {
    const obj = {};
    for (let i = 0; i < cols.length; i++) {
      obj[cols[i].name] = decodeCell(row[i]);
    }
    return obj;
  });
  return {
    results: rows,
    meta: {
      changes: result?.affected_row_count ?? 0,
      last_row_id: result?.last_insert_rowid != null ? Number(result.last_insert_rowid) : null
    }
  };
}

/**
 * Creates a D1-compatible adapter backed by Turso / libSQL's HTTP /v2/pipeline API.
 * @param {string} rawUrl
 * @param {string} authToken
 * @param {Array<{name: string, sql: string}>} migrationList
 */
export async function createTursoDatabase(rawUrl, authToken = "", migrationList = migrations) {
  const baseUrl = normalizeTursoUrl(rawUrl);
  const endpoint = baseUrl + "/v2/pipeline";

  async function executePipeline(statements) {
    const headers = { "Content-Type": "application/json" };
    if (authToken) headers.Authorization = "Bearer " + authToken;
    const requests = statements.map((s) => ({
      type: "execute",
      stmt: { sql: s.sql, args: (s.args || []).map(encodeArg) }
    }));
    requests.push({ type: "close" });

    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ requests })
    });
    if (!res.ok) {
      throw Error("Database HTTP error: " + res.status);
    }
    const payload = await res.json();
    const out = [];
    for (let i = 0; i < statements.length; i++) {
      const entry = payload.results?.[i];
      if (!entry || entry.type === "error") {
        throw Error(entry?.error?.message || "Database query failed.");
      }
      out.push(mapExecuteResult(entry.response?.result));
    }
    return out;
  }

  await executePipeline([
    { sql: "CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)", args: [] }
  ]);
  const [appliedRes] = await executePipeline([
    { sql: "SELECT name FROM local_migrations", args: [] }
  ]);
  const applied = new Set(appliedRes.results.map((r) => r.name));
  for (const m of migrationList) {
    if (applied.has(m.name)) continue;
    const stmts = m.sql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((sql) => ({ sql, args: [] }));
    await executePipeline([
      { sql: "BEGIN", args: [] },
      ...stmts,
      { sql: "INSERT OR IGNORE INTO local_migrations(name) VALUES(?)", args: [m.name] },
      { sql: "COMMIT", args: [] }
    ]);
  }

  return {
    prepare(sql) {
      let args = [];
      return {
        bind(...a) {
          args = a;
          return this;
        },
        _stmt() {
          return { sql, args };
        },
        async run() {
          const [res] = await executePipeline([{ sql, args }]);
          return res;
        },
        async first() {
          const [res] = await executePipeline([{ sql, args }]);
          return res.results[0] ?? null;
        },
        async all() {
          const [res] = await executePipeline([{ sql, args }]);
          return { results: res.results };
        }
      };
    },
    async batch(stmts) {
      if (!stmts.length) return [];
      const results = await executePipeline([
        { sql: "BEGIN", args: [] },
        ...stmts.map((s) => s._stmt()),
        { sql: "COMMIT", args: [] }
      ]);
      return results.slice(1, -1);
    }
  };
}

async function initDatabase(env = process.env) {
  const tursoUrl = env.TURSO_DATABASE_URL || env.LIBSQL_URL;
  if (tursoUrl) {
    return createTursoDatabase(tursoUrl, env.TURSO_AUTH_TOKEN || env.LIBSQL_AUTH_TOKEN || "");
  }
  try {
    return openDatabase(SQLITE_PATH, migrations).DB;
  } catch {
    return openDatabase(":memory:", migrations).DB;
  }
}

export function resolveAppOrigin(env = process.env) {
  if (env.APP_ORIGIN) return env.APP_ORIGIN;
  if (env.VERCEL_PROJECT_PRODUCTION_URL) return "https://" + env.VERCEL_PROJECT_PRODUCTION_URL;
  if (env.VERCEL_URL) return "https://" + env.VERCEL_URL;
  return undefined;
}

/**
 * Returns the Worker environment object for Vercel serverless execution.
 */
export async function getVercelEnv() {
  if (!cachedDbPromise) {
    cachedDbPromise = initDatabase(process.env).catch((err) => {
      cachedDbPromise = null;
      throw err;
    });
  }
  const DB = await cachedDbPromise;
  return {
    DB,
    DINEFLOW_ADMIN_EMAIL: process.env.DINEFLOW_ADMIN_EMAIL,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    APP_ORIGIN: resolveAppOrigin(process.env)
  };
}

export function resetVercelDbCacheForTest() {
  cachedDbPromise = null;
}
