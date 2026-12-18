/**
 * Same-origin proxy to the API service. Keeping the browser on one origin means
 * session cookies need no CORS setup, and `API_INTERNAL_URL` is read at runtime,
 * so one image works in Docker Compose, Kubernetes and local dev.
 */
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HOP_BY_HOP = ["connection", "keep-alive", "transfer-encoding", "upgrade", "host", "content-length"];

async function proxy(req: NextRequest): Promise<Response> {
  const base = process.env.API_INTERNAL_URL ?? "http://localhost:4000";
  const url = `${base}${req.nextUrl.pathname}${req.nextUrl.search}`;
  const headers = new Headers(req.headers);
  for (const h of HOP_BY_HOP) headers.delete(h);
  headers.set("x-forwarded-host", req.headers.get("host") ?? "");
  headers.set("x-forwarded-proto", req.nextUrl.protocol.replace(":", ""));

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      redirect: "manual",
      signal: req.signal,
      // Required by Node when streaming a request body.
      ...(hasBody ? { duplex: "half" } : {}),
    } as RequestInit);
  } catch {
    return Response.json({ error: "The API service is unreachable." }, { status: 502 });
  }

  const out = new Headers(upstream.headers);
  // fetch() already decoded any compression, so the original length no longer applies.
  if (out.has("content-encoding")) out.delete("content-length");
  out.delete("content-encoding");
  out.delete("transfer-encoding");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE, proxy as HEAD };
