import type { AIToolDef } from "./ai-tasks";
import type { AddonAsk, AddonChoice, AddonServer } from "./addons";

/*
 * One question about several servers. The person ticks them, and the app asks each: the model calls a tool once, so it
 * cannot leave one out. A command waits for one yes that names every server, and runs on one after the other.
 */

export const MAX_SERVERS_AT_ONCE = 8;

/** What was chosen, tidied up: one that is ticked alone is simply chosen. */
export function addonChoiceOf(id: AddonChoice["id"], ids: readonly string[]): AddonChoice {
  const some = [...new Set(ids)].slice(0, MAX_SERVERS_AT_ONCE);
  return some.length > 1 ? { id, on: null, some } : { id, on: some[0] ?? null };
}
/** The servers that a conversation is about, as they are there now. None: the model works out which one is meant. */
export function chosenServers<T extends Pick<AddonServer, "id" | "ready">>(servers: readonly T[], choice: Pick<AddonChoice, "on" | "some">): T[] {
  const ids = choice.some?.length ? choice.some : choice.on ? [choice.on] : [];
  return servers.filter((s) => s.ready && ids.includes(s.id)).slice(0, MAX_SERVERS_AT_ONCE);
}

const quoted = (names: readonly string[]) => names.map((n) => `"${n}"`).join(", ");
/** A tool as it is offered when several servers are chosen: without a server it asks them all. The addon itself knows nothing of this. */
export function forSeveral(tool: AIToolDef, count: number): AIToolDef {
  const { properties, required, ...rest } = tool.parameters as { properties?: Record<string, object>; required?: string[] };
  if (count < 2 || !properties?.server) return tool;
  // No names here: what goes to an AI outside is covered in the rules, not in the tools.
  const server = { ...properties.server, description: `Leave this out for all ${count} chosen servers. Name one only when it is about that one alone` };
  return { ...tool, parameters: { ...rest, properties: { ...properties, server }, ...(required ? { required: required.filter((r) => r !== "server") } : {}) } };
}
export const severalRule = (names: readonly string[]): string =>
  `The user chose these ${names.length} servers for this chat, and a question is about all of them unless they name one: ${quoted(names)}. Call a tool once and leave out server: the app then asks every one of them, so do not call it again for each. Name a server only to go deeper on that one. In your answer say for each server what you found, briefly where all is well, and say which one could not be reached. A command without a server runs on one after the other, after one yes, and stops at the first where it fails. When the servers need different commands, make one call for each. A skill that is for one server is only for that one.`;

/** Which of the chosen servers a call is for. Null: it is for the one it names, as ever. */
export function serversMeant(given: unknown, chosen: readonly string[]): string[] | null {
  if (chosen.length < 2) return null;
  const known = (name: string) => chosen.find((c) => c.toLowerCase() === name.toLowerCase());
  if (typeof given === "string" && known(given.trim())) return null;
  const named = (Array.isArray(given) ? given : typeof given === "string" ? given.split(/[,;\n]| and /) : [])
    .flatMap((n) => (typeof n === "string" ? [n.trim().replace(/^["'“”]+|["'“”]+$/g, "")] : []))
    .filter(Boolean);
  if (!named.length || (!known(named[0]!) && /^(?:\*|(?:all|any|both|each|every|everything)\b)/i.test(named[0]!))) return [...chosen];
  const each = [...new Set(named.map((n) => known(n) ?? n))];
  return each.length > 1 || Array.isArray(given) ? each.slice(0, MAX_SERVERS_AT_ONCE) : null;
}
/** The chosen servers that nobody looked at, though the question named none of them in particular. */
export function leftOut(chosen: readonly string[], looked: ReadonlySet<string>, ask: string): string[] {
  const low = ask.toLowerCase();
  if (chosen.length < 2 || chosen.some((n) => low.includes(n.toLowerCase()))) return [];
  return chosen.filter((n) => !looked.has(n));
}

/** The same command on several servers, as one thing to say yes to. The order stays the one it runs in. */
export function askGroups(asks: readonly AddonAsk[]): AddonAsk[][] {
  const groups: AddonAsk[][] = [];
  for (const a of asks) {
    const last = groups.at(-1)?.[0];
    if (last && last.command === a.command && last.why === a.why && last.from?.title === a.from?.title && !groups.at(-1)!.some((x) => x.serverId === a.serverId)) groups.at(-1)!.push(a);
    else groups.push([a]);
  }
  return groups;
}
/** "a", "a and b", "a, b and c", "5 servers". */
export const serverNames = (names: readonly string[]): string => (names.length > 3 ? `${names.length} servers` : names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
