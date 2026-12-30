/** What pages may show in a frame: files and programs of this GleamSuite, and the two players in packages/core/src/web-video.ts. */
export const FRAMES = "frame-src 'self' https://www.youtube-nocookie.com https://player.vimeo.com";

/**
 * The room that programs of Re:Search run in (kit/frame.html): an origin of its own however it is opened, and no way
 * out. What a program may load is said again by the page that is written into it: see packages/core/src/code-run.ts.
 */
export const ROOM = [
  "sandbox allow-scripts allow-pointer-lock",
  "connect-src data: blob:",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "style-src 'unsafe-inline'",
  "form-action 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join("; ");
