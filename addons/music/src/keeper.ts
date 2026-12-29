import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Found, Progress } from "./look.ts";
import type { Shelf } from "./shelf.ts";

/* Has the folder looked through: at the start, every few hours, and when someone asks for it. */

export const EVERY_HOURS = 6;
const SILENT_MS = 120_000;
const MOST_BAD = 50;

export interface State {
  looking: Progress | null;
  /** When the last look was done, and what it found. */
  last: (Found & { at: number }) | null;
  /** Why there is no music, or why it cannot be looked through. */
  trouble: "missing" | "closed" | "empty" | "broken" | null;
}

export class Keeper {
  private child: ChildProcess | null = null;
  private progress: Progress | null = null;
  private trouble: State["trouble"] = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly shelf: Shelf;
  private readonly at: { root: string; index: string; covers: string };
  private readonly log: (line: string) => void;
  constructor(shelf: Shelf, at: { root: string; index: string; covers: string }, log: (line: string) => void = () => {}) {
    this.shelf = shelf;
    this.at = at;
    this.log = log;
  }
  start(): void {
    void this.look();
    this.timer = setInterval(() => void this.look(), EVERY_HOURS * 3_600_000);
    this.timer.unref();
  }
  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.child?.kill("SIGKILL");
  }
  state(): State {
    const last = this.shelf.fact("last");
    return { looking: this.progress, last: last ? (JSON.parse(last) as State["last"]) : null, trouble: this.trouble };
  }

  /** One look at a time. Asked again meanwhile, the one under way is the answer. */
  async look(): Promise<void> {
    if (this.progress) return;
    this.progress = { step: "files", done: 0, total: 0 };
    const bad: string[] = [];
    try {
      for (;;) {
        const end = await this.once(bad);
        if (end === "done") return;
        // It stopped in the middle of a file. The next one goes on without what it was reading then.
        if (!end.length || bad.length + end.length > MOST_BAD) {
          this.trouble = "broken";
          return;
        }
        this.log(`The look stopped at: ${end.join(", ")}`);
        bad.push(...end);
      }
    } finally {
      this.progress = null;
    }
  }
  private once(bad: string[]): Promise<"done" | string[]> {
    return new Promise((resolve) => {
      const child = fork(fileURLToPath(new URL("./looker.ts", import.meta.url)), { execArgv: ["--disable-warning=ExperimentalWarning", "--max-old-space-size=300"], env: { PATH: process.env.PATH ?? "" }, stdio: ["ignore", "ignore", "inherit", "ipc"] });
      this.child = child;
      const open = new Set<string>();
      let done = false;
      let silent = setTimeout(() => child.kill("SIGKILL"), SILENT_MS);
      child.on("message", (m: { progress?: Progress; path?: string; on?: boolean; found?: Found; no?: "missing" | "closed" | "empty"; failed?: string }) => {
        clearTimeout(silent);
        silent = setTimeout(() => child.kill("SIGKILL"), SILENT_MS);
        if (m.progress) this.progress = m.progress;
        if (m.path !== undefined) open[m.on ? "add" : "delete"](m.path);
        if (m.found) {
          this.trouble = null;
          this.shelf.note("last", JSON.stringify({ ...m.found, at: Date.now() }));
          done = true;
        }
        if (m.no) [this.trouble, done] = [m.no, true];
        if (m.failed) {
          this.log(`The look failed: ${m.failed}`);
          [this.trouble, done] = ["broken", true];
        }
      });
      const end = () => {
        clearTimeout(silent);
        this.child = null;
        resolve(done ? "done" : [...open]);
      };
      child.once("error", end);
      child.once("exit", end);
      child.send({ ...this.at, bad });
    });
  }
}
