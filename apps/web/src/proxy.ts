import { NextResponse, type NextRequest } from "next/server";

/** Where the visitor is going, for a page that sends them to sign in or unlock first and wants them back. */
const pathOf = ({ nextUrl }: NextRequest) => {
  const search = new URLSearchParams(nextUrl.search);
  search.delete("_rsc");
  return nextUrl.pathname + (search.size ? `?${search}` : "");
};

/**
 * The app on the phone stays signed in for long and shows what a model wrote, so its pages carry a strict policy: only
 * the app's own scripts run, known by a number that is new for each page. A script that slipped into an answer or a
 * file name would not start. The other pages keep the headers from next.config.ts.
 */
export function proxy(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set("x-path", pathOf(req));
  if (!/^\/m(\/|$)/.test(req.nextUrl.pathname)) return NextResponse.next({ request: { headers } });
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64");
  const policy = [
    "default-src 'self'",
    // React needs eval in development only.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    // Documents opened from the app may hold pictures from the web. An answer cannot: markdownToHtml makes none.
    "img-src 'self' data: blob: https: http:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    // Files that are opened from the app are worked on live, over an address of the admin's choice.
    "connect-src 'self' data: blob: ws: wss:",
    "worker-src 'self' blob:",
    // The two players in packages/core/src/web-video.ts.
    "frame-src 'self' https://www.youtube-nocookie.com https://player.vimeo.com",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ");
  headers.set("x-nonce", nonce);
  // Next reads the number from here and puts it on its own scripts.
  headers.set("content-security-policy", policy);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", policy);
  return res;
}

// Pages only: no part of the program, no picture, and nothing that goes on to the API. Under /m every other address is the app.
export const config = { matcher: ["/((?!api/|_next/|healthz|m/icon/|m/app.webmanifest$|(?!m/).*\\.[a-z0-9]+$).*)"] };
