import worker from "../dist/server/index.js";
import { getVercelEnv } from "../lib/vercel-db.mjs";

const MAX_BODY_BYTES = 262144;

/**
 * Reconstructs the public Request URL when traffic is routed via vercel.json rewrites.
 * @param {Request} request
 */
export function buildVercelRequest(request, bodyBuffer) {
  const raw = new URL(request.url);
  const protoHeader = request.headers.get("x-forwarded-proto")?.split(",")[0].trim().toLowerCase();
  const proto = protoHeader === "http" || protoHeader === "https"
    ? protoHeader
    : raw.protocol.replace(":", "");
  const hostHeader = (request.headers.get("x-forwarded-host") || request.headers.get("host"))?.split(",")[0].trim();
  let target;
  try {
    target = new URL(`${proto}://${hostHeader || raw.host}`);
  } catch {
    target = new URL(raw.origin);
  }

  const rewrittenPath = raw.searchParams.get("__df_path");
  const cleanParams = new URLSearchParams(raw.searchParams);
  cleanParams.delete("__df_path");

  // Always anchor pathname to a single leading slash so protocol-relative paths cannot alter origin.
  target.pathname = rewrittenPath != null ? "/" + rewrittenPath.replace(/^\/+/, "") : raw.pathname;
  target.search = cleanParams.toString();

  return new Request(target.href, {
    method: request.method,
    headers: request.headers,
    body: bodyBuffer && bodyBuffer.byteLength > 0 ? bodyBuffer : undefined
  });
}

export default {
  async fetch(request) {
    try {
      let bodyBuffer = null;
      if (request.method !== "GET" && request.method !== "HEAD") {
        const declaredLength = Number(request.headers.get("content-length"));
        if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
          return Response.json({ error: "Request too large." }, { status: 413 });
        }
        bodyBuffer = await request.arrayBuffer();
        if (bodyBuffer.byteLength > MAX_BODY_BYTES) {
          return Response.json({ error: "Request too large." }, { status: 413 });
        }
      }

      const incoming = buildVercelRequest(request, bodyBuffer);
      const env = await getVercelEnv();
      return await worker.fetch(incoming, env);
    } catch (error) {
      console.error(error);
      return Response.json({ error: "Unexpected server error." }, { status: 500 });
    }
  }
};
