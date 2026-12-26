import { describe, expect, it } from "vitest";
import { GUIDE_CHARS, guideFor, guideRules, pageKind, sysAdminRules } from "../src";

const server = (name: string, os: string) => ({ id: name, name, ready: true, about: { os, cpus: 4, memoryMb: 32_000, diskGb: 80, diskUsedGb: 20, admin: true } });

describe("guides for kinds of systems", () => {
  it("know TrueNAS from 24.10 on, and nothing else", () => {
    for (const os of ["TrueNAS 24.10.2.4", "TrueNAS 25.04.2.6", "TrueNAS 25.10.3", "TrueNAS 26.0.0-BETA.1"]) expect(guideFor(os)).toMatchObject({ id: "truenas" });
    // Before 24.10 its apps ran on Kubernetes, and CORE is FreeBSD: these commands would be wrong there.
    for (const os of ["TrueNAS 24.04.2", "TrueNAS CORE 13.0-U6.1", "TrueNAS", "Debian GNU/Linux 12", "Not TrueNAS 25.10", "", null, undefined]) expect(guideFor(os)).toBeNull();
  });
  it("say when a version is newer than they were checked for", () => {
    expect(guideFor("TrueNAS 26.0.0")!.newer).toBeUndefined();
    expect(guideFor("TrueNAS 27.0.0")!.newer).toBe(true);
    expect(guideRules([server("nas", "TrueNAS 27.0.0")])[0]).toContain("this one is newer");
  });
  it("give the commands the way that version takes them", () => {
    const old = guideFor("TrueNAS 24.10.2")!.text;
    expect(old).toContain("midclt call -j 1 app.redeploy APP");
    expect(old).toContain("midclt call service.restart cifs");
    const mid = guideFor("TrueNAS 25.04.2")!.text;
    expect(mid).toContain("midclt call -j app.redeploy APP");
    expect(mid).toContain("midclt call service.restart cifs");
    const now = guideFor("TrueNAS 25.10.3")!.text;
    expect(now).toContain("midclt call -j service.control RESTART cifs");
    expect(now).not.toContain("service.restart");
  });
  it("send the model to the documentation of that version for the rest", () => {
    const nas = [server("nas", "TrueNAS 25.10.3")];
    expect(guideRules(nas, true)[0]).toContain('search_web "TrueNAS 25.10 documentation"');
    expect(guideRules(nas, true)[0]).toContain("https://www.truenas.com/docs/scale/25.10/");
    // Without the web there is no such tool.
    expect(guideRules(nas)[0]).not.toContain("search_web");
    expect(guideRules(nas)[0]).toContain("https://www.truenas.com/docs/scale/25.10/");
  });
  it("stay short", () => {
    for (const os of ["TrueNAS 24.10.2", "TrueNAS 25.10.3", "TrueNAS 27.0.0"]) expect(guideFor(os)!.text.length).toBeLessThanOrEqual(GUIDE_CHARS);
  });
  it("are given only where they fit", () => {
    const [nas, web] = [server("Terra", "TrueNAS 25.10.3"), server("web-1", "Ubuntu 24.04")];
    const rules = (on: string | null, ...all: ReturnType<typeof server>[]) => sysAdminRules(all, on, ["look_at_server", "run_command"]);
    expect(rules("Terra", nas, web)).toContain('# Guide: TrueNAS\nThis is for "Terra".');
    expect(rules("web-1", nas, web)).not.toContain("# Guide");
    expect(rules(null, nas, web)).toContain("# Guide: TrueNAS");
    expect(rules(null, web)).not.toContain("# Guide");
    // One guide for two of the same version.
    expect(rules(null, nas, server("Luna", "TrueNAS 25.10.1")).match(/# Guide/g)).toHaveLength(1);
    expect(sysAdminRules([{ ...nas, ready: false }], null, [])).not.toContain("# Guide");
  });
  it("count the pages of the maker as documentation, and its forum not", () => {
    expect(["https://www.truenas.com/docs/scale/25.10/scaletutorials/apps/", "https://apps.truenas.com/managing-apps/", "https://api.truenas.com/v25.10/jobs.html"].map(pageKind)).toEqual(["docs", "docs", "docs"]);
    expect(["https://forums.truenas.com/t/x/22324", "https://www.truenas.com/community/threads/x.1/"].map(pageKind)).toEqual(["talk", "talk"]);
  });
});
