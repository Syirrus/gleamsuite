import { describe, expect, it } from "vitest";
import { judge, nextLook, NOTHING_YET, watchWords, type WatchFound, type WatchLook, type WatchState } from "../src/addon-watch";

const FINE: WatchFound = {
  disks: [{ at: "/", percent: 40 }], pools: [{ name: "tank", state: "online", ok: true, percent: 50 }], failed: [],
  containers: [{ name: "jellyfin", state: "up", restarts: 0 }, { name: "backup", state: "stopped", restarts: 0 }], restart: false,
};
const box = (state: "up" | "stopped" | "restarting" | "other", restarts = 0) => [{ name: "jellyfin", state, restarts }];
/** Looks one after the other, an hour apart: what is told at each. */
function told(looks: (Partial<WatchFound> | "silent" | { refused: string })[], from: WatchState = NOTHING_YET, hour = 1) {
  let state = from;
  const said = looks.map((l, i) => {
    const look: WatchLook = l === "silent" ? { silent: true } : "refused" in l ? (l as { refused: string }) : { found: { ...FINE, ...l } };
    const r = judge(state, look, new Date(Date.UTC(2026, 11, 28, i * hour)));
    state = JSON.parse(JSON.stringify(r.state));
    return [...r.fresh.map((p) => p.text), ...r.over.map((p) => p.back)].join("; ");
  });
  return { said, state };
}

describe("what is told of a server", () => {
  it("is nothing while all is well, and each trouble once, and once when it is over", () => {
    expect(told([{}, {}, {}]).said).toEqual(["", "", ""]);
    for (const [bad, text, back] of [
      [{ disks: [{ at: "/mnt/x", percent: 91 }] }, "The disk at “/mnt/x” is 91% full", ""],
      [{ disks: [{ at: "/", percent: 95 }] }, "The disk at “/” is 95% full", "The disk at “/” has room again"],
      [{ pools: [{ name: "tank", state: "degraded", ok: false, percent: 50 }] }, "The storage “tank” is degraded", "The storage “tank” is healthy again"],
      [{ pools: [{ name: "tank", state: "online", ok: true, percent: 93 }] }, "The storage “tank” is 93% full", "The storage “tank” has room again"],
      [{ failed: ["nginx"] }, "The service “nginx” has failed", "The service “nginx” has no failure any more"],
      [{ containers: box("stopped") }, "The container “jellyfin” has stopped", "The container “jellyfin” runs again"],
      [{ containers: box("restarting") }, "The container “jellyfin” starts over and over", "The container “jellyfin” runs again"],
      [{ containers: box("up", 5) }, "The container “jellyfin” starts over and over", ""],
      [{ restart: true }, "A restart is needed to finish updates", "The restart is done"],
    ] as const) {
      const { said } = told([{}, {}, bad, bad, bad, {}, {}] as Partial<WatchFound>[]);
      expect(said.slice(0, 3), text).toEqual(["", "", text]);
      // It started over a while ago and runs since: that is over with the next look.
      if (text.includes("over and over") && !back) expect(said[3]).toBe("The container “jellyfin” runs again");
      else expect(said.slice(3), text).toEqual(["", "", back, ""]);
    }
  });

  it("is that it does not answer, after twice in a row, and what was wrong before stays wrong", () => {
    expect(told(["silent", {}, "silent", {}]).said).toEqual(["", "", "", ""]);
    const { said, state } = told([{ failed: ["nginx"] }, "silent", "silent", "silent"]);
    expect(said).toEqual(["The service “nginx” has failed", "", "It does not answer", ""]);
    expect(state.problems.map((p) => p.key)).toEqual(["service:nginx", "answers"]);
    expect(told([{ failed: ["nginx"] }], state).said).toEqual(["It answers again"]);
    expect([nextLook({ ...NOTHING_YET, missed: 1 }, 1440), nextLook(state, 1440), nextLook(NOTHING_YET, 1440)]).toEqual([5, 60, 1440]);
  });

  it("ends when the server does not let anybody in, until somebody says so", () => {
    const { said, state } = told([{}, { refused: "It did not let “ada” in." }]);
    expect(said[1]).toContain("cannot sign in any more");
    expect(state.refused).toBe("It did not let “ada” in.");
    expect(nextLook(state, 60)).toBeNull();
    expect(told([{}], state)).toMatchObject({ said: ["Sys:Admin can sign in again"], state: { refused: null, problems: [] } });
  });

  it("is not that something is over which only could not be seen, or was taken away", () => {
    const bad = { failed: ["nginx"], containers: box("stopped"), disks: [{ at: "/mnt/usb", percent: 99 }] };
    const unseen = { failed: null, containers: null, disks: null, pools: null, restart: null };
    const { said, state } = told([{}, {}, bad, unseen]);
    expect(said[3]).toBe("");
    expect(state.problems).toHaveLength(3);
    expect(state.unseen).toEqual(["disks", "pools and arrays", "services", "containers", "whether a restart is needed"]);
    const after = told([{ failed: ["nginx"], containers: [], disks: [] }], state);
    expect(after.said).toEqual([""]);
    expect(after.state.problems.map((p) => p.key)).toEqual(["service:nginx"]);
  });

  it("leaves jobs alone that run for a moment, and what was off from the start", () => {
    expect(told([{ containers: box("stopped") }, { containers: box("up") }, { containers: box("stopped") }]).said).toEqual(["", "", ""]);
    expect(told([{}, {}, { containers: box("other") }]).said).toEqual(["", "", ""]);
  });

  it("does not go back and forth at the edge, and becomes quiet about what comes back all day", () => {
    const at = (percent: number) => ({ disks: [{ at: "/", percent }] });
    expect(told([at(91), at(89), at(91), at(88), at(87)]).said.filter(Boolean)).toEqual(["The disk at “/” is 91% full", "The disk at “/” has room again"]);
    const flaps = Array.from({ length: 20 }, (_, i) => (i % 2 ? {} : { failed: ["cron"] }));
    expect(told(flaps).said.filter((s) => s.includes("has failed"))).toHaveLength(3);
    // A day later it is news again, and one that stays is told in the end.
    expect(told([...flaps, ...Array.from({ length: 10 }, () => ({ failed: ["cron"] }))]).said.filter((s) => s.includes("has failed"))).toHaveLength(4);
  });

  it("is nothing while the person looks on, who then hears when it is over", () => {
    const seen = judge(NOTHING_YET, { found: { ...FINE, failed: ["nginx"] } }, new Date(), true);
    expect(seen).toMatchObject({ fresh: [], over: [], state: { problems: [{ key: "service:nginx" }] } });
    expect(told([{ failed: ["nginx"] }, {}], seen.state).said).toEqual(["", "The service “nginx” has no failure any more"]);
  });

  it("names nothing on a lock screen unless the device may show it", () => {
    const { fresh, state } = judge(NOTHING_YET, { found: { ...FINE, failed: ["nginx", "cron"] } }, new Date());
    expect(watchWords("Terra", fresh, [], 2, false)).toEqual({ title: "A server needs a look", body: "" });
    expect(watchWords("Terra", fresh, [], 2, true)).toEqual({ title: "Terra", body: "The service “nginx” has failed, and 1 more." });
    const { over } = judge(state, { found: FINE }, new Date());
    expect(watchWords("Terra", [], over, 0, false)).toEqual({ title: "A server is fine again", body: "" });
    expect(watchWords("Terra", [], over.slice(1), 1, false).title).not.toContain("A server is fine");
    expect(watchWords("Terra", [], over.slice(1), 1, true).body).toBe("The service “cron” has no failure any more.");
  });
});
