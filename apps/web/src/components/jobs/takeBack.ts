import type { FileMeta } from "@gleamsuite/core";
import { runDriveOps, type DriveOp } from "@/components/drive/agent";
import { ApiError, api } from "@/lib/api";

/** An open file saves a moment after it changes, so what the task itself wrote may be stored a little after it ended. */
const GRACE_MS = 10_000;

type UndoStep = Extract<DriveOp, { op: "trash" | "restore" | "move" | "rename" | "star" | "revert" }>;

/**
 * Takes back what a task changed in Drive. Files that are gone, or in the trash already, are passed over. Where that
 * would also take away work done since, nothing is changed and the reason is returned, until the person says `anyway`.
 */
export async function undoTask(jobId: string, anyway: boolean): Promise<string | null> {
  const { steps, at } = await api<{ steps: UndoStep[]; at: string }>(`/ai/jobs/${jobId}/undo`);
  const files = new Map<string, FileMeta>();
  const ids = [...new Set(steps.map((s) => s.id))];
  const look = async () => {
    for (let id = ids.shift(); id; id = ids.shift()) {
      try {
        files.set(id, (await api<{ file: FileMeta }>(`/files/${id}`)).file);
      } catch (err) {
        // Deleted for good, or no longer shared with the person: there is nothing left to put back.
        if (!(err instanceof ApiError) || (err.status !== 404 && err.status !== 403)) throw err;
      }
    }
  };
  await Promise.all([look(), look(), look(), look()]);
  const left = steps.filter((s) => {
    const file = files.get(s.id);
    return !!file && !(s.op === "trash" && file.trashedAt);
  });
  if (!anyway) {
    const warning = await workSince(left, files, new Date(at).getTime() + GRACE_MS);
    if (warning) return warning;
  }
  await runDriveOps(left);
  await api(`/ai/jobs/${jobId}/undone`, { method: "POST" });
  return null;
}

/** What the person would lose sight of, in a sentence, or null when nothing was done since. */
async function workSince(steps: UndoStep[], files: Map<string, FileMeta>, since: number): Promise<string | null> {
  const own = new Set(steps.map((s) => s.id));
  for (const s of steps) {
    const folder = files.get(s.id)!;
    if (s.op !== "trash" || folder.kind !== "folder") continue;
    const inside = (await api<{ files: FileMeta[] }>(`/files?parent=${encodeURIComponent(s.id)}`)).files.filter((f) => !own.has(f.id));
    if (inside.length) return `“${folder.name}” now holds ${inside.length === 1 ? "another file" : `${inside.length} other files`}. Undo moves the folder to the trash with everything in it.`;
  }
  const edited = steps.filter((s) => (s.op === "trash" || s.op === "revert") && files.get(s.id)!.kind !== "folder" && new Date(files.get(s.id)!.updatedAt).getTime() > since);
  const first = edited[0];
  if (!first) return null;
  if (edited.length > 1) return `${edited.length} of these files were edited since. Undo takes those edits away too.`;
  const name = `“${files.get(first.id)!.name}”`;
  return first.op === "trash"
    ? `${name} was edited since. Undo moves it to the trash, with those edits.`
    : `${name} was edited since. Undo puts the earlier version back; the edits stay in its version history.`;
}
