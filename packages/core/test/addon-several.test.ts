import { describe, expect, it } from "vitest";
import { addonChoiceOf, askGroups, askTitle, chosenServers, commandsBlock, draftSkill, forSeveral, goodCommands, leftOut, MAX_SERVERS_AT_ONCE, ranMessages, RUN_COMMAND, serversMeant, stillUnseen, sysAdminRules, worthKeeping, type AddonAsk, type AddonRan, type AddonSkill } from "../src";

const server = (id: string, name = id, ready = true) => ({ id, name, ready, about: null });
const all = [server("a", "web-1"), server("b", "web-2"), server("c", "nas"), server("d", "old", false)];
const names = ["web-1", "web-2", "nas"];
const ran = (on: string, command: string, more: Partial<AddonRan> = {}): AddonRan => ({ id: `${on}${command}`, at: "2026-12-28T10:00:00Z", when: "28 Dec, 11:00", tool: RUN_COMMAND, args: { server: on, command }, server: on, text: "done", end: "ok", ...more });
const asks = (on: string, command: string, more: Partial<AddonAsk> = {}): AddonAsk => ({ id: `${on}-${command}`, server: on, serverId: on, user: "ada", command, admin: false, password: false, why: "For this", warnings: [], sure: false, copies: [], guarded: false, ...more });

describe("several servers", () => {
  it("are chosen by ticking, and one alone is simply chosen", () => {
    expect(addonChoiceOf("sys-admin", ["a"])).toEqual({ id: "sys-admin", on: "a" });
    expect(addonChoiceOf("sys-admin", [])).toEqual({ id: "sys-admin", on: null });
    expect(addonChoiceOf("sys-admin", ["a", "b", "a"])).toEqual({ id: "sys-admin", on: null, some: ["a", "b"] });
    expect(addonChoiceOf("sys-admin", Array.from({ length: 20 }, (_, i) => `s${i}`)).some).toHaveLength(MAX_SERVERS_AT_ONCE);
    // Those that are gone or not ready do not count.
    expect(chosenServers(all, { on: null, some: ["b", "d", "gone"] }).map((s) => s.id)).toEqual(["b"]);
    expect(chosenServers(all, { on: null })).toEqual([]);
  });

  it("are all asked when a call names none, and one when it names one", () => {
    for (const none of [undefined, "", "all", "All servers", "*", "each server", []]) expect(serversMeant(none, names), String(none)).toEqual(names);
    expect(serversMeant("nas", names)).toBeNull();
    expect(serversMeant("another", names)).toBeNull();
    expect(serversMeant("web-1, NAS", names)).toEqual(["web-1", "nas"]);
    expect(serversMeant(["web-2"], names)).toEqual(["web-2"]);
    // A server may be called so.
    expect(serversMeant("all-in-one", ["all-in-one", "nas"])).toBeNull();
    expect(serversMeant("tom and jerry", ["tom and jerry", "nas"])).toBeNull();
    expect(serversMeant(undefined, ["nas"])).toBeNull();
    // Nor does a word at its beginning make one that was not chosen, or an exception, into all of them.
    for (const other of ["all-in-one", "any-host", "all except web-1", "both but not the nas"]) expect(serversMeant(other, names), other).toBeNull();
    for (const all of ["all 3 servers", "all of them", "all the chosen servers", "both", "Everything"]) expect(serversMeant(all, names), all).toEqual(names);
  });

  it("make the server optional in a tool only then, and put no name into it", () => {
    const tool = { name: "look", description: "", parameters: { type: "object", properties: { server: { type: "string", description: "Name" }, parts: {} }, required: ["server", "parts"] } };
    expect(forSeveral(tool, 1)).toBe(tool);
    expect(forSeveral(tool, 3)).toMatchObject({ parameters: { required: ["parts"], properties: { server: { type: "string", description: expect.stringContaining("all 3 chosen") } } } });
    expect(tool.parameters.required).toEqual(["server", "parts"]);
  });

  it("stand in the rules by name, and with one chosen the rules are what they were", () => {
    const rules = sysAdminRules(all, ["a", "c"], [RUN_COMMAND]);
    expect(rules).toContain('these 2 servers');
    expect(rules).toContain('"web-1", "nas"');
    expect(sysAdminRules(all, ["a"], [RUN_COMMAND])).toBe(sysAdminRules(all, "a", [RUN_COMMAND]));
    expect(sysAdminRules(all, [], [RUN_COMMAND])).toBe(sysAdminRules(all, null, [RUN_COMMAND]));
  });

  it("that nobody looked at are named, unless the question was about one", () => {
    expect(leftOut(names, new Set(["web-1"]), "Are the disks full?")).toEqual(["web-2", "nas"]);
    expect(leftOut(names, new Set(["web-1"]), "Restart nginx on Web-1")).toEqual([]);
    expect(leftOut(names, new Set(names), "Are the disks full?")).toEqual([]);
  });

  it("have one yes for one command, with every server in the question", () => {
    const list = [asks("a", "uptime"), asks("b", "uptime"), asks("c", "uptime"), asks("a", "df"), asks("a", "df")];
    expect(askGroups(list).map((g) => g.map((a) => a.server).join())).toEqual(["a,b,c", "a", "a"]);
    // The same title from another place is another source, and says so on the card.
    const from = (url: string) => ({ from: { title: "Fix nginx", url } }) as Partial<AddonAsk>;
    expect(askGroups([asks("a", "x", from("https://nginx.org/fix")), asks("b", "x", from("https://www.reddit.com/fix"))])).toHaveLength(2);
    expect(askTitle(list.slice(0, 3))).toBe("Run this command on a, b and c?");
    expect(askTitle(list.slice(0, 4))).toBe("Run these 2 commands on a, b and c?");
    expect(askTitle(["a", "b", "c", "d"].map((s) => asks(s, "uptime")))).toBe("Run this command on 4 servers?");
    expect(askTitle([asks("a", "uptime")])).toBe("Run this command on a?");
  });
});

describe("what did not run on one of them", () => {
  const look = (server: string, command: string, more: object = {}) => ({ server, title: "Command", command, ...more });
  const missed = look("b", "", { missed: "upgrade it", unseen: "It failed on a before." });

  it("stays under the answer, whatever else was run or looked at there", () => {
    expect(stillUnseen([look("b", "uptime"), missed, { server: "b", title: "Memory", command: "free" }, look("b", "df")])).toEqual([missed]);
    expect(stillUnseen([look("b", "upgrade it"), missed])).toEqual([missed]);
    expect(stillUnseen([missed, look("b", "upgrade it", { agreed: true })])).toEqual([]);
  });

  it("is something else than a look that worked in another way", () => {
    const blind = { server: "a", title: "Containers", command: "docker ps", unseen: "No rights." };
    expect(stillUnseen([blind, blind])).toEqual([blind]);
    expect(stillUnseen([blind, { ...blind, unseen: undefined }])).toEqual([]);
    expect(stillUnseen([{ server: "a", title: "File", command: "", unseen: "Away." }, { server: "a", title: "Disks", command: "df" }])).toEqual([]);
  });
});

describe("what ran on several servers", () => {
  const draft = { worked: true, name: "Clear it", use_when: "The cache is stale", steps: [1], check: 1, finished_when: "It says done" };

  it("counts as one step, and makes a skill for any of them", () => {
    const good = goodCommands([ran("a", "clear-cache --all"), ran("b", "clear-cache --all"), ran("c", "clear-cache --all", { end: "failed" })]);
    expect(good).toHaveLength(1);
    expect(commandsBlock(good, [])).toContain('1. on "a", "b": clear-cache');
    expect(draftSkill(draft, { good, asked: [], skills: [] })).toMatchObject({ server: "", steps: [{ command: "clear-cache --all" }] });
    const three = [ran("a", "x"), ran("b", "x"), ran("c", "x")];
    expect(worthKeeping({ ran: three, now: three, by: [], lookedUp: false })).toBe(false);
  });

  it("makes one for the only server where all of it ran, and never changes that of a single one", () => {
    const good = goodCommands([ran("a", "prepare it"), ran("a", "clear-cache"), ran("b", "clear-cache")]);
    expect(draftSkill({ ...draft, steps: [1, 2], check: 2 }, { good, asked: [], skills: [] })).toMatchObject({ server: "a" });
    const mine = { id: "s", name: "Clear it", server: { id: "a", name: "a" }, steps: [{ command: "other" }], when: "", finished: "", mind: "" } as unknown as AddonSkill;
    const both = goodCommands([ran("a", "clear-cache"), ran("b", "clear-cache")]);
    expect(draftSkill(draft, { good: both, asked: [], skills: [mine] })).not.toHaveProperty("updates");
  });

  it("stays whole for the next questions, one look on eight servers too", () => {
    const eight = Array.from({ length: 8 }, (_, i) => ran(`s${i}`, "uptime"));
    expect(ranMessages(eight, false)[0]!.role === "assistant" && ranMessages(eight, false)).toHaveLength(9);
    const steps = Array.from({ length: 8 }, (_, i) => ran("a", `step ${i}`));
    expect(ranMessages(steps, false)).toHaveLength(6);
  });
});
