"use client";
import * as React from "react";
import { PICTURE_FILE, WALLPAPER_PRESETS, cleanWallpaper, type FileKind, type User } from "@gleamsuite/core";
import { driveTools, madeBy, runDriveOps as runOps, type DriveOp, type DriveToolOptions, type Handoff, type TreeItem } from "@gleamsuite/core/agent";
import { api } from "@/lib/api";
import { saveWallpaper, storedPictureAccent, uploadWallpaper } from "@/lib/wallpaper";
import { describePicture } from "@/lib/ai";
import type { AgentConfig } from "@/components/editor/EditorChrome";
import { StreamedMarkdown } from "@/components/editor/StreamedMarkdown";
import { docStateFromMarkdown } from "@/components/docs/newDocState";

export type { DriveOp, TreeItem } from "@gleamsuite/core/agent";

const fail = (message: string): never => {
  throw new Error(message);
};

/** Runs steps against the server in order and returns the steps that take them back, in the order to run them. */
export const runDriveOps = (ops: DriveOp[], real = new Map<string, string>(), by: "assistant" | "hand" = "hand") => runOps({ api, docState: docStateFromMarkdown }, ops, { real, by });

/** A small table of cell values, for the preview. */
function RowsTable({ rows }: { rows: string[][] }) {
  return (
    <div className="max-h-96 overflow-auto">
      <table className="w-full border-collapse text-[13px]">
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri}>
              {r.map((v, ci) => (
                <td key={ci} className="border border-border px-2 py-1 align-top">
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The assistant's set_wallpaper: a picture from the listing or a built-in wallpaper, with its softness. */
async function setWallpaperFrom(a: Record<string, unknown>, numbered: TreeItem[]): Promise<string> {
  const { user } = await api<{ user: User }>("/auth/me");
  let wall = cleanWallpaper(user.wallpaper);
  const said: string[] = [];
  if (a.picture !== undefined && a.picture !== null) {
    const i = Number(a.picture);
    const item = Number.isInteger(i) ? numbered[i - 1] : undefined;
    if (!item) return fail(`picture must be a number from 1 to ${numbered.length}.`);
    if (item.kind !== "blob" || !PICTURE_FILE.test(item.name)) return fail(`Item ${i} ("${item.name}") is not a picture.`);
    const res = await fetch(`/api/files/${item.id}/download`, { credentials: "same-origin" });
    if (!res.ok) return fail(`"${item.name}" could not be read (${res.status}).`);
    const blob = await res.blob();
    // The download may not say it is a picture; the name already did.
    wall = await uploadWallpaper(blob.type.startsWith("image/") ? blob : new Blob([blob], { type: "image/jpeg" }));
    said.push(`"${item.name}" is now the wallpaper`);
  } else if (typeof a.builtin === "string") {
    const preset = WALLPAPER_PRESETS.find((p) => p.id === a.builtin);
    if (a.builtin === "none") {
      wall = { ...wall, kind: "none" };
      said.push("The wallpaper is off");
    } else if (preset) {
      wall = { ...wall, kind: "preset", preset: preset.id };
      said.push(`The wallpaper is now ${preset.name}`);
    } else return fail(`builtin must be none or one of ${WALLPAPER_PRESETS.map((p) => p.id).join(", ")}.`);
  }
  const blur = typeof a.blur === "number" ? a.blur : undefined;
  const shade = typeof a.shade === "number" ? a.shade : undefined;
  const depth = typeof a.depth === "boolean" ? a.depth : undefined;
  let matchAccent = typeof a.match_accent === "boolean" ? a.match_accent : undefined;
  let photoAccent = wall.photoAccent;
  // A picture uploaded before colours were picked gets its colour now.
  if (matchAccent && wall.kind === "photo" && !photoAccent && wall.photo) {
    photoAccent = (await storedPictureAccent(`/api/wallpapers/${wall.photo}`).catch(() => null)) ?? undefined;
    if (!photoAccent) {
      matchAccent = undefined;
      said.push("the picture has too little colour to match the accent to it");
    }
  }
  wall = await saveWallpaper({
    ...wall,
    ...(blur !== undefined ? { blur } : {}),
    ...(shade !== undefined ? { shade } : {}),
    ...(depth !== undefined ? { depth } : {}),
    ...(matchAccent !== undefined ? { matchAccent, photoAccent } : {}),
  });
  if (blur !== undefined) said.push(`blur ${wall.blur}`);
  if (shade !== undefined) said.push(`shade ${wall.shade}%`);
  if (depth !== undefined) said.push(`depth ${wall.depth ? "on" : "off"}`);
  if (matchAccent !== undefined) said.push(wall.matchAccent ? "the accent now follows the wallpaper's colour" : "the accent is the theme's own again");
  if (!said.length) return fail("Give a picture, a built-in wallpaper, or a blur, shade, depth or match_accent to change.");
  return `${said.join(", ")}. It shows behind My Drive and Re:Search; the user can fine-tune it in Settings › Appearance.`;
}

/** Tools of the Drive assistant in the browser, with what the panel shows of its plan. */
export function createDriveAgent({ onApplied, onHandoff, onMade, ...opts }: Omit<DriveToolOptions, "api" | "look" | "setWallpaper"> & {
  /** Called after the changes were made, with the steps that undo them. */
  onApplied: (undo: DriveOp[], count: number) => void | Promise<void>;
  /** After the changes are made: files whose own assistant takes over, in order. */
  onHandoff?: (list: Handoff[]) => void;
  /** After the changes are made: the one file they created, when they made exactly one and handed nothing over. */
  onMade?: (file: { id: string; kind: FileKind; name: string }) => void;
}): AgentConfig {
  const { plan, ...tools } = driveTools({ ...opts, api, look: describePicture, setWallpaper: setWallpaperFrom });
  return {
    ...tools,
    changes: () => "drive",
    apply: async (calls) => {
      const made = plan(calls);
      const real = new Map<string, string>();
      const undo = await runDriveOps(made.ops, real, "assistant");
      await onApplied(undo, calls.length);
      const { file, handoffs } = madeBy(made, real);
      if (file) onMade?.(file);
      if (handoffs.length) onHandoff?.(handoffs);
    },
    preview: (calls) => {
      const sim = plan(calls);
      const lines = sim.lines();
      return {
        ...tools.preview(calls),
        view: (
          <div className="text-sm">
            <p className="mb-2 text-muted">The folder as it would look. Changed items are marked.</p>
            <ul className="font-mono text-[13px] leading-6">
              {lines.map((l, i) => (
                <li key={i} className={l.trashed ? "text-muted line-through" : undefined} style={{ whiteSpace: "pre" }}>
                  {l.text}
                  {l.note && <span className="ml-3 rounded bg-accent/15 px-1.5 py-0.5 font-sans text-xs text-text no-underline">{l.note}</span>}
                </li>
              ))}
            </ul>
            {sim.added.map((c, i) => (
              <section key={`add${i}`} className="mt-4 rounded-lg border border-border">
                <p className="border-b border-border bg-surface-2 px-3 py-1.5 text-xs font-medium text-muted">
                  {c.add.kind === "doc" ? "Added to the end of" : c.add.kind === "sheet" ? "Rows added below the data in" : "New last slide in"} {c.path}
                  {c.add.kind === "sheet" && c.add.sheet ? ` (tab ${c.add.sheet})` : ""}
                </p>
                {c.add.kind === "doc" ? (
                  <StreamedMarkdown text={c.add.markdown} streaming={false} className="max-h-96 overflow-y-auto px-3 py-2 text-sm leading-relaxed text-text" />
                ) : c.add.kind === "sheet" ? (
                  <RowsTable rows={c.add.rows} />
                ) : (
                  <div className="px-3 py-2 text-sm">
                    {c.add.title && <p className="font-semibold">{c.add.title}</p>}
                    {c.add.body && <p className="mt-1 whitespace-pre-wrap text-text">{c.add.body}</p>}
                  </div>
                )}
              </section>
            ))}
            {sim.handoffs.length > 0 && (
              <section className="mt-4 rounded-lg border border-border px-3 py-2 text-sm">
                <p className="mb-1 text-xs font-medium text-muted">Afterwards, one at a time, each file opens and its own assistant proposes the rest for you to approve:</p>
                <ol className="list-decimal pl-5">
                  {sim.handoffs.map((h, i) => (
                    <li key={i}>
                      <span className="font-medium">{h.name}</span>: {h.request}
                    </li>
                  ))}
                </ol>
              </section>
            )}
            {sim.sheets.map((c, i) => (
              <section key={`sheet${i}`} className="mt-4 rounded-lg border border-border">
                <p className="border-b border-border bg-surface-2 px-3 py-1.5 text-xs font-medium text-muted">New spreadsheet: {c.path}</p>
                <RowsTable rows={c.rows} />
              </section>
            ))}
            {sim.created.map((c, i) => (
              <section key={i} className="mt-4 rounded-lg border border-border">
                <p className="border-b border-border bg-surface-2 px-3 py-1.5 text-xs font-medium text-muted">New document: {c.path}</p>
                <StreamedMarkdown text={c.markdown} streaming={false} className="max-h-96 overflow-y-auto px-3 py-2 text-sm leading-relaxed text-text" />
              </section>
            ))}
          </div>
        ),
      };
    },
  };
}
