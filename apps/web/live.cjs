/*
 * Carries the live connection of open files through the web app, at /ws on the address of the page itself. Next answers
 * ordinary requests only, so this is loaded in front of it: node -r ./live.cjs server.js
 *
 * PUBLIC_WS_URL can name another way to the API, which is tried first. When it is wrong, or a phone cannot reach that
 * port, files open over this one: whoever sees the page can reach it.
 */
const http = require("node:http");
const https = require("node:https");

const LIVE = /^\/ws\/[\w-]{1,64}(?:\?|$)/;
/** How long the API may take to answer that it takes the connection. */
const PATIENCE = 15_000;

/** Passes one connection on. What travels in it is not looked at. */
function pass(req, socket, head) {
  let base;
  try {
    base = new URL(process.env.API_INTERNAL_URL || "http://localhost:4000");
  } catch {
    return void socket.destroy();
  }
  const refuse = (line) => {
    if (socket.writable) socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };
  // The ticket in the address says who it is, so no cookies go along.
  const headers = { ...req.headers, host: base.host, "x-forwarded-host": req.headers.host ?? "" };
  delete headers.cookie;
  const up = (base.protocol === "https:" ? https : http).request({
    protocol: base.protocol, hostname: base.hostname.replace(/^\[|\]$/g, ""), port: base.port || undefined, path: req.url, method: "GET", headers, agent: false, timeout: PATIENCE,
  });
  socket.on("error", () => socket.destroy());
  socket.on("close", () => up.destroy());
  up.on("timeout", () => up.destroy(new Error("no answer")));
  up.on("error", () => refuse("502 Bad Gateway"));
  up.on("response", (res) => {
    res.resume();
    refuse(`${res.statusCode} ${res.statusMessage ?? ""}`);
  });
  up.on("upgrade", (res, other, first) => {
    const lines = [];
    for (let i = 0; i < res.rawHeaders.length; i += 2) lines.push(`${res.rawHeaders[i]}: ${res.rawHeaders[i + 1]}`);
    for (const s of [socket, other]) {
      s.setTimeout(0);
      s.setNoDelay(true);
      s.setKeepAlive(true, 30_000);
    }
    other.on("error", () => socket.destroy());
    other.on("close", () => socket.destroy());
    socket.on("close", () => other.destroy());
    if (socket.destroyed) return void other.destroy();
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join("\r\n")}\r\n\r\n`);
    if (first.length) socket.write(first);
    if (head.length) other.write(head);
    other.pipe(socket).pipe(other);
  });
  up.end();
}

/** Lets a server carry live connections. Everything else goes on as it was. */
function carry(server) {
  const emit = server.emit;
  server.emit = function (event, ...rest) {
    if (event !== "upgrade" || !LIVE.test(rest[0].url ?? "")) return emit.call(this, event, ...rest);
    pass(...rest);
    return true;
  };
  return server;
}

module.exports = { carry };

// Loaded with -r: the server that Next makes is the one to carry them.
if (module.parent?.id === "internal/preload") {
  const create = http.createServer;
  http.createServer = (...args) => carry(create(...args));
}
