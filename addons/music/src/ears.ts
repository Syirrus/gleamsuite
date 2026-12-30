import { fork, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { readdir, rm, stat, utimes } from "node:fs/promises";
import { setPriority } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Job } from "./hearer.ts";

/*
 * Has songs listened to, each in a process of its own that gives way to everything else, and keeps what came out. One
 * song at a time: a server at home has other things to do. The results can be thrown away at any time.
 */

const HEARER = fileURLToPath(new URL("./hearer.ts", import.meta.url));
export type What = Job["what"];
/** Goes up when the same song would come out differently. */
const FORM: Record<What, number> = { light: 1, words: 1, notes: 1 };
const LONGEST_MS: Record<What, number> = { light: 15 * 60_000, words: 30_000, notes: 30 * 60_000 };
const MOST_BYTES = 600_000_000;
const MOST_WAITING = 20;

export interface Heard {
  id: string;
  size: number;
  mtime: number;
  seconds: number;
}
export type Answer = { file: string } | { done: number } | { failed: string };
interface Work {
  name: string;
  job: Job;
  done: number;
  end: Promise<Answer>;
  tell: (a: Answer) => void;
}

export class Ears {
  private readonly folder: string;
  private readonly log: (line: string) => void;
  private readonly waiting: Work[] = [];
  private now: Work | null = null;
  private child: ChildProcess | null = null;
  /** Files that cannot be listened to. They are not tried again until they change, or until the container starts anew. */
  private readonly bad = new Map<string, string>();
  constructor(folder: string, log: (line: string) => void = () => {}) {
    this.folder = folder;
    this.log = log;
    mkdirSync(folder, { recursive: true });
  }
  close(): void {
    this.waiting.length = 0;
    this.child?.kill("SIGKILL");
  }

  /** What is there, or how far it is after waiting for it a little. */
  async hear(what: What, song: Heard, file: string, waitMs: number): Promise<Answer> {
    const name = `${song.id}-${song.size.toString(36)}-${Math.floor(song.mtime).toString(36)}.${what}${FORM[what]}`;
    const out = path.join(this.folder, name);
    if (existsSync(out)) {
      // Those that were not looked at for the longest time go first.
      void utimes(out, new Date(), new Date()).catch(() => {});
      return { file: out };
    }
    const failed = this.bad.get(name);
    if (failed) return { failed };
    let work = this.now?.name === name ? this.now : this.waiting.find((w) => w.name === name);
    if (!work) {
      let tell: Work["tell"] = () => {};
      const end = new Promise<Answer>((resolve) => (tell = resolve));
      work = { name, job: { what, file, out, seconds: song.seconds }, done: 0, end, tell };
      // The one that was asked for last is the one that someone looks at.
      this.waiting.unshift(work);
      for (const old of this.waiting.splice(MOST_WAITING)) old.tell({ done: 0 });
      this.next();
    }
    let late: NodeJS.Timeout | undefined;
    const mine = work;
    const some = new Promise<Answer>((resolve) => (late = setTimeout(() => resolve({ done: mine.done }), waitMs)));
    return Promise.race([work.end, some]).finally(() => clearTimeout(late));
  }

  private next(): void {
    if (this.now) return;
    const work = this.waiting.shift();
    if (!work) return;
    this.now = work;
    const child = (this.child = fork(HEARER, { execArgv: ["--disable-warning=ExperimentalWarning", "--max-old-space-size=300"], env: { PATH: process.env.PATH ?? "" }, stdio: ["ignore", "ignore", "inherit", "ipc"] }));
    try {
      if (child.pid) setPriority(child.pid, 15);
    } catch {
      /* it is only slower for the others then */
    }
    const late = setTimeout(() => child.kill("SIGKILL"), LONGEST_MS[work.job.what]);
    let answer: Answer = { failed: "It stopped while listening." };
    child.on("message", (m: { done?: number; ok?: true; failed?: string }) => {
      if (m.done !== undefined) work.done = m.done;
      if (m.ok) answer = { file: work.job.out };
      if (m.failed) answer = { failed: m.failed };
    });
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      clearTimeout(late);
      this.now = this.child = null;
      if ("failed" in answer) {
        this.log(`Could not listen to ${work.job.file}: ${answer.failed}`);
        if (this.bad.size > 5_000) this.bad.clear();
        this.bad.set(work.name, answer.failed);
      } else void this.tidy().catch(() => {});
      work.tell(answer);
      this.next();
    };
    child.once("error", end);
    child.once("exit", end);
    child.send(work.job);
  }

  /** Keeps the folder small. */
  async tidy(most = MOST_BYTES): Promise<void> {
    const busy = this.now ? `${this.now.name}.new` : "";
    const all = [];
    for (const name of await readdir(this.folder)) {
      if (name === busy) continue;
      const file = path.join(this.folder, name);
      const s = await stat(file).catch(() => null);
      if (!s) continue;
      if (name.endsWith(".new")) await rm(file, { force: true });
      else all.push({ file, size: s.size, at: s.mtimeMs });
    }
    let size = all.reduce((n, f) => n + f.size, 0);
    for (const f of all.sort((a, b) => a.at - b.at)) {
      if (size <= most) return;
      await rm(f.file, { force: true });
      size -= f.size;
    }
  }
}
