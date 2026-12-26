import { createGunzip } from "node:zlib";
import { BLIND, checked, fileLook, findWebLog, folderLook, type Look, logLook, PART_IDS, type PartId, PARTS, pathOf, realLook, together, webLogLook } from "./look.ts";
import { mask } from "./mask.ts";
import type { Servers } from "./servers.ts";
import { Trouble } from "./ssh.ts";
import type { Server } from "./vault.ts";
import { type Table, WebLog } from "./weblog.ts";

/* What the AI is offered. All of it reads; nothing here changes a server. */

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean };
}
export interface Answer {
  content: { type: "text"; text: string }[];
  structuredContent: { server: string; serverId: string; ran: { title: string; command: string; unseen?: string }[]; counted?: string; tables?: Table[] };
  isError?: boolean;
}

const READS = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
const SERVER = { type: "string", description: "Name of the server, as the user calls it" };
const SINCE = "How far back: 30m, 24h, 7d, or a day such as 2026-12-20";

export const TOOLS: Tool[] = [
  {
    name: "look_at_server", title: "Look at a server", annotations: READS,
    description: `See how a server is doing. Choose the parts that matter; several at once are fine. ${PART_IDS.map((id) => `${id}: ${PARTS[id].title.toLowerCase()}`).join("; ")}.`,
    inputSchema: { type: "object", properties: { server: SERVER, parts: { type: "array", items: { type: "string", enum: PART_IDS }, description: "Which parts" } }, required: ["server", "parts"] },
  },
  {
    name: "read_server_log", title: "Read a log", annotations: READS,
    description: "Read the last lines of one log: of a service (such as nginx, ssh, or system for everything), of a container, or a log file by its path. Narrow it down with since, contains or errors_only instead of reading much.",
    inputSchema: {
      type: "object",
      properties: {
        server: SERVER, service: { type: "string", description: "Name of a systemd service, or system, or kernel" }, container: { type: "string", description: "Name of a container" }, path: { type: "string", description: "Path of a log file" },
        lines: { type: "integer", description: "How many lines, 120 unless said, 400 at most" }, since: { type: "string", description: SINCE }, contains: { type: "string", description: "Only lines with these words" }, errors_only: { type: "boolean", description: "Only errors" },
      },
      required: ["server"],
    },
  },
  {
    name: "count_web_log", title: "Count a web server's log", annotations: READS,
    description: "Count the access log of a web server (nginx, Apache, Caddy, Traefik), older parts included: requests over time, pages, slowest pages, bots, addresses, error codes. A program counts, so the numbers are exact. Use this for how busy or slow a website is, and before a report or chart.",
    inputSchema: {
      type: "object",
      properties: { server: SERVER, path: { type: "string", description: "Path of the access log. Leave out for the usual place" }, container: { type: "string", description: "Name of the container, when the web server runs in one" }, since: { type: "string", description: SINCE }, until: { type: "string", description: "Up to when, in the same way" } },
      required: ["server"],
    },
  },
  {
    name: "read_server_file", title: "Read a file", annotations: READS,
    description: "Read a text file on a server, such as a settings file. Passwords and keys in it are hidden. Files that hold nothing else are not read.",
    inputSchema: { type: "object", properties: { server: SERVER, path: { type: "string", description: "Full path" }, from: { type: "integer", description: "First line" }, lines: { type: "integer", description: "How many lines, 300 unless said" }, contains: { type: "string", description: "Only lines with these words" } }, required: ["server", "path"] },
  },
  {
    name: "list_server_folder", title: "See a folder", annotations: READS,
    description: "See what is in a folder on a server, with sizes and dates.",
    inputSchema: { type: "object", properties: { server: SERVER, path: { type: "string", description: "Full path" } }, required: ["server", "path"] },
  },
];

/** What the AI gets to read of one call at most. */
const MOST = 24_000;
/** Read of a web server's log at most, as plain text. */
const MOST_LOG = 400 * 1024 * 1024;

/** Without colours, and without characters that nobody would see and only the AI would read. */
export const clean = (text: string): string =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g, "")
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]|\p{Variation_Selector}|[\u{e0000}-\u{e0fff}]/gu, "");

/** The newest part of what is too long, as whole lines. */
function newest(text: string, most: number): string {
  if (text.length <= most) return text;
  const from = text.indexOf("\n", text.length - most);
  return `(Too long. These are the last lines.)\n${text.slice(from < 0 ? text.length - most : from + 1)}`;
}
const oldest = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, text.lastIndexOf("\n", most) > 0 ? text.lastIndexOf("\n", most) : most)}\n(Too long. The rest was left out.)`);

const SENTENCES: ReadonlySet<string> = new Set(Object.values(BLIND));
/** Why a look saw nothing, or not all, when it says so. */
const unseenIn = (text: string | null | undefined): string | undefined => (text === null || text === undefined ? "Nothing came back." : text.split("\n").find((l) => SENTENCES.has(l.trim()))?.trim());

/** `each`: what each look brought, when there are several. */
const say = (server: Server, text: string, looks: Look[], tables?: Table[], each?: (string | null | undefined)[]): Answer => ({
  content: [{ type: "text", text }],
  structuredContent: { server: server.name, serverId: server.id, ran: looks.map((l, i) => {
      const unseen = unseenIn(each ? each[i] : text);
      return { title: l.title, command: l.shown, ...(unseen ? { unseen } : {}) };
    }), ...(tables?.length ? { counted: "Web requests", tables } : {}) },
});

type Args = Record<string, unknown>;

export async function call(servers: Servers, owner: string, name: string, args: Args, signal?: AbortSignal): Promise<Answer> {
  const server = servers.named(owner, args.server);
  const one = async (look: Look, seconds = 30, most = MOST) => {
    const { parts, late } = await servers.look(server, [look], { seconds, bytes: most * 8, signal });
    return { text: mask(clean(parts[0] ?? "")).trim(), late };
  };
  /** Where the path leads in the end. A link must not open what would be refused by its own name. */
  const real = async (path: unknown): Promise<string> => {
    const { out } = await servers.run(server, realLook(pathOf(path)), { seconds: 15, bytes: 4_000, signal });
    return checked(out.split("\n")[0]!.trim());
  };

  switch (name) {
    case "look_at_server": {
      const asked = Array.isArray(args.parts) ? args.parts : [args.parts];
      const known = [...new Set(asked)].filter((p): p is PartId => PART_IDS.includes(p as PartId));
      // A small model may make up a name. The overview is what it mostly means: load, memory and disk.
      const ids: PartId[] = known.length ? known : ["overview"];
      const looks: Look[] = ids.map((id) => PARTS[id]);
      const { parts, late } = await servers.look(server, looks, { seconds: ids.includes("disk_use") ? 90 : 40, bytes: 600_000, signal });
      const each = Math.floor(MOST / ids.length);
      const text = looks.map((l, i) => `## ${l.title}\n${parts[i] === null ? (late ? "This took too long and was stopped." : "Nothing came back.") : oldest(mask(clean(parts[i])), each) || "Nothing."}`).join("\n\n");
      return say(server, text, looks, undefined, looks.map((_, i) => (parts[i] === null && late ? "This took too long and was stopped." : parts[i])));
    }
    case "read_server_log": {
      const look = logLook(args, args.path ? await real(args.path) : undefined);
      const { text, late } = await one(look, 45);
      return say(server, newest(text, MOST) || (late ? "This took too long and was stopped. Ask for less, for example with since." : "No lines like that."), [look]);
    }
    case "read_server_file": {
      const look = fileLook(args, await real(args.path));
      return say(server, oldest((await one(look)).text, MOST), [look]);
    }
    case "list_server_folder": {
      const look = folderLook(args);
      return say(server, oldest((await one(look)).text, MOST) || "The folder is empty.", [look]);
    }
    case "count_web_log": {
      let look: Look;
      if (args.container) look = webLogLook({ container: args.container, since: args.since }, MOST_LOG);
      else {
        const path = args.path || (await servers.run(server, findWebLog, { seconds: 15, bytes: 4_000, signal })).out.trim();
        if (!path) throw new Trouble("No log of a web server is in the usual places. It may run in a container: look at the containers, then count with its name. Or give the path of the log.", 404);
        look = webLogLook({ real: await real(path) }, MOST_LOG);
      }
      const { log, cut, trouble } = await count(servers, server, look, args, signal);
      if (trouble) return { ...say(server, trouble, [look]), isError: true };
      return say(server, log.summary(cut), [look], log.tables());
    }
  }
  throw new Trouble(`There is no tool called ${name.slice(0, 60)}.`, 404);
}

/** Unpacks the log as it comes and counts it, so that it is never held as a whole. */
async function count(servers: Servers, server: Server, look: Look, args: Args, signal?: AbortSignal): Promise<{ log: WebLog; cut: boolean; trouble?: string }> {
  const log = new WebLog(args);
  const gunzip = createGunzip();
  let size = 0;
  let broken = false;
  const decode = new TextDecoder();
  gunzip.on("data", (part: Buffer) => {
    size += part.length;
    log.push(decode.decode(part, { stream: true }));
  });
  const read = new Promise<void>((done) => gunzip.on("end", done).on("error", () => ((broken = true), done())).on("close", done));
  // Its lines of standard output are the packed log, after the mark of the look.
  let head = "";
  let begun = false;
  const ran = await servers.run(server, together([look]), {
    seconds: 150, bytes: MOST_LOG, signal,
    take: (part) => {
      if (begun) return void gunzip.write(part);
      head += part.toString("latin1");
      const at = head.indexOf("\n");
      if (at < 0) return;
      begun = true;
      gunzip.write(Buffer.from(head.slice(at + 1), "latin1"));
    },
  });
  gunzip.end();
  await read;
  log.end();
  if (ran.code === 3 || !size) return { log, cut: false, trouble: clean(ran.err).trim().split("\n")[0]?.slice(0, 300) || (ran.late ? "The server took too long to send its log. Ask for a shorter time." : "The log is empty.") };
  return { log, cut: size >= MOST_LOG - 1 || ran.late || broken };
}

