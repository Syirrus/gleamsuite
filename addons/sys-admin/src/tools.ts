import { createGunzip } from "node:zlib";
import { BLIND, checked, FILE_MOST, fileLook, findWebLog, folderLook, type Look, logLook, PART_IDS, type PartId, PARTS, pathOf, realLook, together, webLogLook } from "./look.ts";
import type { Asking, Commands, UndoShown } from "./command.ts";
import { MOST_COMMAND, MOST_MINUTES } from "./command.ts";
import { clean } from "./clean.ts";
import { wholeOutput } from "./live.ts";
import { mask } from "./mask.ts";
import type { Servers } from "./servers.ts";
import { Trouble } from "./ssh.ts";
import type { Server } from "./vault.ts";
import { type Table, WebLog } from "./weblog.ts";

/* What the AI is offered. What reads runs at once. A command of its own waits for the yes of the person. */

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean };
}
/** What came back from the server, for the person to read. The AI gets `content`. */
export interface Wrote {
  text: string;
  /** Only a part of it is kept. */
  cut?: boolean;
  /** How a command ended; null when nobody knows. */
  code?: number | null;
}
export interface Answer {
  content: { type: "text"; text: string }[];
  structuredContent: { server: string; serverId: string; ran: { title: string; command: string; unseen?: string; wrote?: Wrote; undo?: UndoShown; shut?: { why: string; back: boolean } }[]; counted?: string; tables?: Table[]; asks?: Asking };
  isError?: boolean;
}

const READS = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
const ASKS = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };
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
  {
    name: "run_command", title: "Run a command", annotations: ASKS,
    description:
      `Run any shell command on a server, one that changes something or one that reads what the other tools cannot, such as a folder that only the administrator may see. It does not run when you call it: the app shows the user the exact command and asks them, and it runs after their yes. So call it right away instead of asking in your reply. For several steps call it several times in one turn, in order: the user sees them together, and it stops at the first that fails. Nobody can type anything while it runs: use options such as -y, and no editors or pagers. For another system that this server can reach: ssh -o BatchMode=yes -o ConnectTimeout=10 user@host 'command'.`,
    inputSchema: {
      type: "object",
      properties: {
        server: SERVER, command: { type: "string", description: `The command, as short and as plain as it can be, ${MOST_COMMAND} characters at most. Leave out sudo and set as_admin instead` },
        as_admin: { type: "boolean", description: "Run all of it as administrator, through sudo. Only where it is needed" }, why: { type: "string", description: "One short sentence for the user: what it does, and what it changes, if anything" },
        minutes: { type: "integer", description: `How long it may take at most, 2 unless said, ${MOST_MINUTES} at most` },
      },
      required: ["server", "command", "why"],
    },
  },
];

/** What the AI gets to read of one call at most. */
const MOST = 24_000;
/** Read of a web server's log at most, as plain text. */
const MOST_LOG = 400 * 1024 * 1024;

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

/** `each`: what each look brought, when there are several. `wrote`: what the person can read of each. */
const say = (server: Server, text: string, looks: Look[], tables?: Table[], each?: (string | null | undefined)[], wrote?: (string | null)[]): Answer => ({
  content: [{ type: "text", text }],
  structuredContent: { server: server.name, serverId: server.id, ran: looks.map((l, i) => {
      const unseen = unseenIn(each ? each[i] : text);
      return { title: l.title, command: l.shown, ...(unseen ? { unseen } : wrote?.[i] ? { wrote: { text: wrote[i]! } } : {}) };
    }), ...(tables?.length ? { counted: "Web requests", tables } : {}) },
});

type Args = Record<string, unknown>;

const SHUT = ({ name: server, user }: Server, { why, back }: { why: string; back: boolean }): string =>
  `After this command nobody could sign in to ${server} any more: ${why.replaceAll(`“${user}”`, "this user")}. ${back ? `So ${server} took the change back by itself, and everything about the way in is as it was before. The change is NOT in place. Tell the user so, and what was wrong with it.` : `${server} should take the change back by itself within a few minutes, but that could not be seen yet. Tell the user so. Do nothing more on ${server} now.`}`;
const CHANGED = (undo: UndoShown): string => `Changed by it, with a copy kept by the app, so the user can take it back with the Undo button under your answer: ${undo.files.slice(0, 12).map((f) => `${f.path} (${f.how === "made" ? "new" : f.how})`).join(", ")}${undo.files.length > 12 ? ` and ${undo.files.length - 12} more` : ""}.`;

/** `approved`: the number of a command that the person said yes to, and `next` of those that follow it. It comes from GleamSuite, never from the AI. */
export async function call(servers: Servers, commands: Commands, owner: string, name: string, args: Args, signal?: AbortSignal, approved?: string, next: string[] = []): Promise<Answer> {
  if (name === "run_command") {
    if (approved === undefined) {
      const server = servers.named(owner, args.server);
      const asks = await commands.ask(owner, server, args, signal);
      return { content: [{ type: "text", text: "This waits for the user's yes. Nothing ran yet." }], structuredContent: { server: server.name, serverId: server.id, ran: [], asks } };
    }
    const { server, asking, text, code, late, cut, undo, shut } = await commands.run(owner, approved, signal, next);
    const end = late ? "It took too long, so nobody waits for it any more. It may still run on the server, or have stopped halfway." : cut ? "It wrote more than can be taken in and was stopped." : code === 0 ? "It ended well (exit code 0)." : `It failed (exit code ${code ?? "unknown"}).`;
    const out = newest(mask(clean(text)).trim(), MOST);
    return {
      content: [{ type: "text", text: [...(shut ? [SHUT(server, shut)] : []), `${end}\n${out ? `It wrote:\n${out}` : "It wrote nothing."}`, ...(undo ? [CHANGED(undo)] : [])].join("\n") }],
      structuredContent: { server: server.name, serverId: server.id, ran: [{ title: asking.admin ? "Command, as administrator" : "Command", command: asking.command, wrote: { ...wholeOutput(text), code: late || cut ? null : code }, ...(undo ? { undo } : {}), ...(shut ? { shut } : {}) }] },
      ...(late || cut || shut || code !== 0 ? { isError: true } : {}),
    };
  }
  const server = servers.named(owner, args.server);
  const one = async (look: Look, seconds = 30, bytes = MOST * 8, whole = false) => {
    const { parts, late } = await servers.look(server, [look], { seconds, bytes, signal });
    return { text: mask(clean(parts[0] ?? ""), whole).trim(), late };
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
      const wrote = parts.map((part) => (part === null ? null : oldest(mask(clean(part)), each)));
      const text = looks.map((l, i) => `## ${l.title}\n${wrote[i] === null ? (late ? "This took too long and was stopped." : "Nothing came back.") : wrote[i] || "Nothing."}`).join("\n\n");
      return say(server, text, looks, undefined, looks.map((_, i) => (parts[i] === null && late ? "This took too long and was stopped." : parts[i])), wrote);
    }
    case "read_server_log": {
      const look = logLook(args, args.path ? await real(args.path) : undefined);
      const { text, late } = await one(look, 45);
      const wrote = newest(text, MOST);
      return say(server, wrote || (late ? "This took too long and was stopped. Ask for less, for example with since." : "No lines like that."), [look], undefined, undefined, [wrote]);
    }
    case "read_server_file": {
      const look = fileLook(args, await real(args.path));
      const text = oldest(look.pick((await one(look, 30, FILE_MOST + 10_000, true)).text).trim(), MOST);
      return say(server, text, [look], undefined, undefined, [text]);
    }
    case "list_server_folder": {
      const look = folderLook(args);
      const text = oldest((await one(look)).text, MOST);
      return say(server, text || "The folder is empty.", [look], undefined, undefined, [text]);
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
  // A server says how much it sends, packed, and not how much comes out of it.
  let full = false;
  const stop = () => {
    full = true;
    gunzip.destroy();
  };
  gunzip.on("data", (part: Buffer) => {
    if (full) return;
    size += part.length;
    log.push(decode.decode(part, { stream: true }));
    if (size > MOST_LOG) stop();
  });
  const read = new Promise<void>((done) => gunzip.on("end", done).on("error", () => ((broken = true), done())).on("close", done));
  // Its lines of standard output are the packed log, after the mark of the look.
  let head = "";
  let begun = false;
  const ran = await servers.run(server, together([look]), {
    seconds: 150, bytes: MOST_LOG, signal,
    take: (part) => {
      if (full) return;
      if (begun) return void gunzip.write(part);
      head += part.toString("latin1");
      const at = head.indexOf("\n");
      if (at < 0) return;
      begun = true;
      gunzip.write(Buffer.from(head.slice(at + 1), "latin1"));
    },
  });
  // What waits to be unpacked is worth no more than a little of everybody's time.
  const over = setTimeout(stop, 20_000);
  if (!full) gunzip.end();
  await read;
  clearTimeout(over);
  log.end();
  if (ran.code === 3 || !size) return { log, cut: false, trouble: clean(ran.err).trim().split("\n")[0]?.slice(0, 300) || (ran.late ? "The server took too long to send its log. Ask for a shorter time." : "The log is empty.") };
  return { log, cut: full || size >= MOST_LOG - 1 || ran.late || broken };
}

