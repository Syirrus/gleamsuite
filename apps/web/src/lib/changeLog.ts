import type * as Y from "yjs";
import { fileShape, type FileKind } from "@gleamsuite/core";
import { ChangeKeeper, applyLogged as applyWith, tellDriveChanges, tellFileChanges, type Logged, type Told } from "@gleamsuite/core/agent";
import { api } from "./api";

export type { Logged } from "@gleamsuite/core/agent";

/** The files looked at last. Each holds the file's words, so only a few are remembered. */
const keepers = new Map<string, ChangeKeeper>();
function keeperOf(fileId: string): ChangeKeeper {
  const keeper = keepers.get(fileId) ?? new ChangeKeeper(api, fileId);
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
  await new Promise<void>((resolve, reject) => {
    // The person need not wait for the log.
    const done = async () => {
      await apply();
      resolve();
    };
    applyWith(keeperOf(of.fileId), of, made, done).catch(reject);
  });
}

/** What the model is told about earlier changes with a request. Null when nothing is known, or it cannot be had now. */
export async function tellChanges(of: Logged | undefined, o: { ask: string; contextTokens?: number; page?: boolean; strict?: boolean }): Promise<Told | null> {
  if (!of) return null;
  return of === "drive" ? tellDriveChanges(api, o) : tellFileChanges(keeperOf(of.fileId), of, o);
}
