import type * as Y from "yjs";
import {
  asksChanges, asksOwnFiles, batchNow, changeBlock, changesBetween, fileShape,
  type ChangeBatch, type FileKind, type FileShape, type Here,
} from "@gleamsuite/core";
import { ApiError, api } from "./api";

/*
 * What changed in a file, for "what did I change on the previous slide?". The file is compared with how it was at the
 * last look: before the first edit of a visit, before each request to the assistant, and around what the assistant
 * applies. The app does the comparing, so the answer does not hang on what a model remembers.
 */

/** A file with a log of its own, or Drive, whose log the server keeps. */
export type Logged = { fileId: string; kind: FileKind; doc: Y.Doc; here: Here } | "drive";

interface Log {
  batches: ChangeBatch[];
  base: { at: string; shape: FileShape } | null;
  since: string | null;
}

/** The log only ever helps: a request does not wait longer than this for it. */
const PATIENCE_MS = 4_000;

class ChangeKeeper {
  private log: Promise<Log> | null = null;
  /** One look at a time, in the order they were taken. */
  private line: Promise<unknown> = Promise.resolve();

  constructor(private readonly fileId: string) {}

  /** Writes down how the file is, with what changed since the last look: by hand, or what the assistant was asked to do. */
  look(shape: FileShape, made?: { ask: string; did: string[] }): Promise<Log | null> {
    const next = this.line.then(() => this.compare(shape, made)).catch(() => {
      // Read again next time: what is remembered here may not be what was saved.
      this.log = null;
      return null;
    });
    this.line = next;
    return next;
  }

  private async compare(shape: FileShape, made?: { ask: string; did: string[] }): Promise<Log> {
    for (let again = false; ; again = true) {
      const log = await (this.log ??= api<Log>(`/files/${this.fileId}/changes`));
      const found = log.base ? changesBetween(log.base.shape, shape) : { items: [], more: 0 };
      if (log.base && !made && !found.items.length && JSON.stringify(log.base.shape) === JSON.stringify(shape)) return log;
      const batch = made
        ? { by: "assistant", ask: made.ask.slice(0, 4000), did: made.did.slice(0, 200).map((d) => d.slice(0, 1000)), ...found }
        : found.items.length ? { by: "hand", ...found } : undefined;
      try {
        const saved = await api<{ batch: ChangeBatch | null; at: string | null }>(`/files/${this.fileId}/changes`, { body: { seen: log.base?.at ?? null, shape, ...(batch ? { batch } : {}) } });
        const now: Log = {
          batches: saved.batch ? [...log.batches, saved.batch] : log.batches,
          base: saved.at ? { at: saved.at, shape } : null,
          since: log.since ?? saved.at,
        };
        this.log = Promise.resolve(now);
        return now;
      } catch (err) {
        // Another window was quicker: compared once more, with what it saved.
        if (again || !(err instanceof ApiError) || err.status !== 409) throw err;
        this.log = null;
      }
    }
  }
}

/** The files looked at last. Each holds the file's words, so only a few are remembered. */
const keepers = new Map<string, ChangeKeeper>();
function keeperOf(fileId: string): ChangeKeeper {
  const keeper = keepers.get(fileId) ?? new ChangeKeeper(fileId);
  keepers.delete(fileId);
  keepers.set(fileId, keeper);
  if (keepers.size > 6) keepers.delete(keepers.keys().next().value!);
  return keeper;
}

/** Notes how an open file is right before the first edit of this visit, so what is changed by hand can be told later. */
export function watchChanges(fileId: string, kind: FileKind, doc: Y.Doc): () => void {
  const first = (tr: Y.Transaction) => {
    if (!tr.local) return;
    stop();
    const shape = fileShape(kind, doc);
    if (shape) void keeperOf(fileId).look(shape);
  };
  const stop = () => doc.off("beforeTransaction", first);
  doc.on("beforeTransaction", first);
  return stop;
}

/** Has the assistant's changes made, and writes down what they came to. */
export async function applyLogged(of: Logged | undefined, made: { ask: string; did: string[] }, apply: () => void | Promise<void>): Promise<void> {
  if (!of || of === "drive") return apply();
  const keeper = keeperOf(of.fileId);
  const before = fileShape(of.kind, of.doc);
  await apply();
  const after = fileShape(of.kind, of.doc);
  if (!before || !after) return;
  void keeper.look(before);
  void keeper.look(after, made);
}

export interface Told {
  /** For the model, in front of the request; empty when there is nothing to tell. */
  text: string;
  /** Whether the request is about what was changed, and how many changes it was told of. */
  about: boolean;
  shown: number;
  /** It is about the person's own files for sure, so what was read on the web has no part in it. */
  own: boolean;
  /** What became of changes the assistant made at an earlier request, by what it said it would do. */
  fate: (ask: string, did: string[]) => "partly" | "undone" | null;
}

const soon = <T,>(p: Promise<T | null>): Promise<T | null> => Promise.race([p, new Promise<null>((done) => setTimeout(() => done(null), PATIENCE_MS))]);

/** What the model is told about earlier changes with a request. Null when nothing is known, or it cannot be had now. */
export async function tellChanges(of: Logged | undefined, o: { ask: string; contextTokens?: number; page?: boolean }): Promise<Told | null> {
  if (!of) return null;
  const about = asksChanges(o.ask);
  const small = !!o.contextTokens && o.contextTokens < 24_000;
  const chars = about ? (small ? 3_000 : 7_000) : small ? 700 : 1_500;
  if (of === "drive") {
    // Searching the web for how something changed is not about the person's files.
    const own = asksOwnFiles(o.ask);
    if (!about || (o.page && !own)) return null;
    const log = await soon(api<{ batches: ChangeBatch[] }>("/drive/changes").catch(() => null));
    const block = log && changeBlock({ batches: log.batches, now: null, ask: o.ask, here: {}, chars, of: "Drive" });
    return block ? { ...block, own, fate: () => null } : null;
  }
  const now = fileShape(of.kind, of.doc);
  if (!now) return null;
  const log = await soon(keeperOf(of.fileId).look(now));
  if (!log) return null;
  const block = changeBlock({ batches: log.batches, now, ask: o.ask, here: of.here, chars, ...(log.since ? { since: log.since } : {}) });
  return {
    text: block?.text ?? "",
    about,
    shown: block?.shown ?? 0,
    own: about,
    fate: (ask, did) => {
      const same = did.map((d) => d.slice(0, 1000)).join("\n");
      const batch = log.batches.findLast((b) => b.by === "assistant" && b.did?.join("\n") === same && b.ask === ask.slice(0, 500));
      const state = batch ? batchNow(batch, now) : null;
      return state === "there" ? null : state;
    },
  };
}
