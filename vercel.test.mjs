import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import vercelHandler, { buildVercelRequest } from "./api/index.js";
import { createTursoDatabase, resolveAppOrigin, resetVercelDbCacheForTest } from "./lib/vercel-db.mjs";
import worker from "./dist/server/index.js";

// 1. Verify build artifacts required by Vercel
for (const file of [
  "dist/server/index.js",
  "dist/server/migrations.js",
  "public/style.css",
  "public/app.js",
  "public/images/pizza.jpg",
  "public/images/cafe.jpg",
  "vercel.json",
  "api/index.js"
]) {
  assert.ok(fs.existsSync(file), `Expected build/deploy file missing: ${file}`);
}
assert.equal(fs.existsSync("public/index.html"), false, "public/index.html must not exist so page routes pass through api/index.js");

const vercelConfig = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
assert.equal(vercelConfig.buildCommand, "npm run build");
assert.equal(vercelConfig.outputDirectory, "public");
assert.ok(Array.isArray(vercelConfig.rewrites) && vercelConfig.rewrites.length > 0);

// 2. Verify buildVercelRequest safely restores rewritten paths without origin confusion
{
  const rewritten = buildVercelRequest(
    new Request("https://internal.vercel.app/api/index?__df_path=//evil.com/api/session&foo=1", {
      headers: { "x-forwarded-proto": "https", "x-forwarded-host": "dineflow.vercel.app" }
    })
  );
  const u = new URL(rewritten.url);
  assert.equal(u.origin, "https://dineflow.vercel.app");
  assert.equal(u.pathname, "/evil.com/api/session");
  assert.equal(u.search, "?foo=1");
}

// 3. Verify Vercel serverless handler end-to-end across public routes, API, QR, and auth
resetVercelDbCacheForTest();
delete process.env.TURSO_DATABASE_URL;
delete process.env.LIBSQL_URL;
process.env.VERCEL_PROJECT_PRODUCTION_URL = "dineflow.vercel.app";
process.env.GOOGLE_CLIENT_ID = "test-client-id";
process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
process.env.DINEFLOW_ADMIN_EMAIL = "admin@example.com";

assert.equal(resolveAppOrigin({ APP_ORIGIN: "https://custom.example", VERCEL_PROJECT_PRODUCTION_URL: "a.vercel.app" }), "https://custom.example");
assert.equal(resolveAppOrigin({ VERCEL_PROJECT_PRODUCTION_URL: "a.vercel.app", VERCEL_URL: "b.vercel.app" }), "https://a.vercel.app");
assert.equal(resolveAppOrigin({ VERCEL_URL: "b.vercel.app" }), "https://b.vercel.app");

const vercelHeaders = {
  "x-forwarded-proto": "https",
  "x-forwarded-host": "dineflow.vercel.app"
};

for (const route of ["/", "/explore", "/menu/the-urban-cafe", "/owner/demo", "/owner", "/admin"]) {
  const res = await vercelHandler.fetch(
    new Request(`https://internal.vercel.app/api/index?__df_path=${encodeURIComponent(route)}&table=1`, {
      headers: vercelHeaders
    })
  );
  assert.equal(res.status, 200, `Expected 200 for ${route}`);
  assert.ok((res.headers.get("content-type") || "").includes("text/html"));
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  const html = await res.text();
  assert.ok(html.includes("DineFlow"), `Missing DineFlow shell on ${route}`);
}

{
  const dirRes = await vercelHandler.fetch(
    new Request("https://internal.vercel.app/api/index?__df_path=/api/directory", { headers: vercelHeaders })
  );
  assert.equal(dirRes.status, 200);
  const dir = await dirRes.json();
  assert.ok(dir.some((r) => r.slug === "the-urban-cafe"), "Directory should include sample restaurant");

  const menuRes = await vercelHandler.fetch(
    new Request("https://internal.vercel.app/api/index?__df_path=/api/menu/the-urban-cafe&scan=1", {
      headers: { ...vercelHeaders, "x-forwarded-for": "203.0.113.10" }
    })
  );
  assert.equal(menuRes.status, 200);
  const menu = await menuRes.json();
  assert.equal(menu.items.length, 5);

  const orderRes = await vercelHandler.fetch(
    new Request("https://internal.vercel.app/api/index?__df_path=/api/order", {
      method: "POST",
      headers: {
        ...vercelHeaders,
        origin: "https://dineflow.vercel.app",
        "content-type": "application/json"
      },
      body: JSON.stringify({ slug: "the-urban-cafe", table: 2, items: [{ id: "pizza1", qty: 2 }] })
    })
  );
  assert.equal(orderRes.status, 201);
  const order = await orderRes.json();
  assert.equal(order.total, 49800);
  assert.equal(order.demo, true);

  const qrRes = await vercelHandler.fetch(
    new Request("https://internal.vercel.app/api/index?__df_path=/api/qr&slug=the-urban-cafe&table=2", {
      headers: vercelHeaders
    })
  );
  assert.equal(qrRes.status, 200);
  assert.ok((await qrRes.text()).includes("<svg"));

  const authRes = await vercelHandler.fetch(
    new Request("https://internal.vercel.app/api/index?__df_path=/auth/login&return_to=/owner", {
      headers: vercelHeaders
    })
  );
  assert.equal(authRes.status, 303);
  const authLoc = new URL(authRes.headers.get("location"));
  assert.equal(authLoc.origin, "https://accounts.google.com");
  assert.equal(authLoc.searchParams.get("redirect_uri"), "https://dineflow.vercel.app/auth/callback");

  const largeRes = await vercelHandler.fetch(
    new Request("https://internal.vercel.app/api/index?__df_path=/api/order", {
      method: "POST",
      headers: { ...vercelHeaders, origin: "https://dineflow.vercel.app", "content-type": "application/json" },
      body: "x".repeat(270000)
    })
  );
  assert.equal(largeRes.status, 413);
}

// 4. Verify Turso / libSQL HTTP pipeline adapter against a real SQLite engine over mocked fetch
{
  const backingDb = new DatabaseSync(":memory:");
  const originalFetch = globalThis.fetch;
  let seenAuth = null;

  const encodeValue = (v) => {
    if (v === null || v === undefined) return { type: "null" };
    if (typeof v === "number") return Number.isInteger(v) ? { type: "integer", value: String(v) } : { type: "float", value: String(v) };
    return { type: "text", value: String(v) };
  };
  const decodeValue = (a) => {
    if (!a || a.type === "null") return null;
    if (a.type === "integer" || a.type === "float") return Number(a.value);
    return a.value;
  };

  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://test-db.turso.io/v2/pipeline");
    seenAuth = init.headers.Authorization;
    const { requests } = JSON.parse(init.body);
    const results = requests.map((req) => {
      if (req.type === "close") return { type: "ok", response: { type: "close" } };
      const sql = req.stmt.sql;
      const args = (req.stmt.args || []).map(decodeValue);
      try {
        const trimmed = sql.trim().toUpperCase();
        if (trimmed === "BEGIN" || trimmed === "COMMIT" || trimmed === "ROLLBACK") {
          backingDb.exec(sql);
          return { type: "ok", response: { type: "execute", result: { cols: [], rows: [], affected_row_count: 0, last_insert_rowid: null } } };
        }
        const stmt = backingDb.prepare(sql);
        if (trimmed.startsWith("SELECT") || trimmed.includes("RETURNING")) {
          const rows = stmt.all(...args);
          const cols = rows[0] ? Object.keys(rows[0]).map((name) => ({ name })) : [];
          return {
            type: "ok",
            response: {
              type: "execute",
              result: {
                cols,
                rows: rows.map((r) => cols.map((c) => encodeValue(r[c.name]))),
                affected_row_count: 0,
                last_insert_rowid: null
              }
            }
          };
        }
        const info = stmt.run(...args);
        return {
          type: "ok",
          response: {
            type: "execute",
            result: {
              cols: [],
              rows: [],
              affected_row_count: info.changes,
              last_insert_rowid: info.lastInsertRowid != null ? String(info.lastInsertRowid) : null
            }
          }
        };
      } catch (err) {
        return { type: "error", error: { message: err.message } };
      }
    });
    return Response.json({ results });
  };

  try {
    const DB = await createTursoDatabase("libsql://test-db.turso.io", "turso-secret");
    assert.equal(seenAuth, "Bearer turso-secret");
    const token = "T".repeat(43);
    backingDb
      .prepare("INSERT INTO auth_sessions(token_hash,user_id,email,expires_at) VALUES(?,?,?,?)")
      .run(createHash("sha256").update(token).digest("base64url"), "owner-1", "owner@example.com", Math.floor(Date.now() / 1000) + 3600);

    const env = { DB, DINEFLOW_ADMIN_EMAIL: "admin@example.com" };
    const createRes = await worker.fetch(
      new Request("https://dineflow.vercel.app/api/restaurants", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://dineflow.vercel.app",
          cookie: "dineflow_session=" + token
        },
        body: JSON.stringify({ name: "Turso Bistro", location: "Cuttack", tables: 6, plan: "Growth" })
      }),
      env
    );
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.slug, "turso-bistro");

    const wsRes = await worker.fetch(
      new Request("https://dineflow.vercel.app/api/workspace?scope=owner", {
        headers: { cookie: "dineflow_session=" + token }
      }),
      env
    );
    assert.equal(wsRes.status, 200);
    const ws = await wsRes.json();
    assert.equal(ws.restaurants.length, 1);
    assert.equal(ws.restaurants[0].slug, "turso-bistro");

    const dirTursoRes = await worker.fetch(
      new Request("https://dineflow.vercel.app/api/directory"),
      env
    );
    assert.equal(dirTursoRes.status, 200);
    const dirTurso = await dirTursoRes.json();
    assert.ok(dirTurso.some((r) => r.slug === "the-urban-cafe"));

    const tursoOrderRes = await worker.fetch(
      new Request("https://dineflow.vercel.app/api/order", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://dineflow.vercel.app",
          "x-real-ip": "198.51.100.7"
        },
        body: JSON.stringify({ slug: "the-urban-cafe", table: 1, items: [{ id: "pizza1", qty: 1 }] })
      }),
      env
    );
    assert.equal(tursoOrderRes.status, 201);
    assert.equal((await tursoOrderRes.json()).total, 24900);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

console.log("PASS: Vercel build outputs, serverless rewrites/origin handling, QR/orders/auth entrypoints, and Turso HTTP DB adapter.");
