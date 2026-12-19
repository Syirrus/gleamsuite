"use client";
import * as React from "react";
import type { AIToolCall } from "@gleamsuite/core";
import { api } from "@/lib/api";
import type { AgentConfig } from "@/components/editor/EditorChrome";
import { StreamedMarkdown } from "@/components/editor/StreamedMarkdown";
import { docStateFromMarkdown } from "@/components/docs/newDocState";

export interface TreeItem {
  id: string;
  name: string;
  kind: string;
  parentId: string | null;
  starred?: boolean;
}

/** One reversible step, as it is sent to the server. */
export type DriveOp =
  | { op: "mkdir"; id: string; name: string; parent: string | null }
  | { op: "move"; id: string; parent: string | null }
  /** `parent` undefined leaves the copy where the server puts it, next to the original. */
  | { op: "copy"; id: string; copy: string; parent?: string | null }
  | { op: "rename"; id: string; name: string }
  /** A new document with the text the assistant wrote, in Markdown. */
  | { op: "create"; id: string; name: string; parent: string | null; markdown: string }
  | { op: "trash"; id: string }
  | { op: "restore"; id: string }
  | { op: "star"; id: string; on: boolean };

const KIND: Record<string, string> = { folder: "folder", doc: "document", sheet: "spreadsheet", slides: "presentation", blob: "upload" };
const ROOT = "\u0000root";
const fail = (message: string): never => {
  throw new Error(message);
};

interface Node {
  id: string;
  name: string;
  kind: string;
  parent: string;
  trashed?: boolean;
  starred?: boolean;
  /** How the node differs from the listing, for the preview. */
  note?: string;
}

/** The folder tree in memory. Proposed changes are replayed on it to check them, preview them and turn them into steps. */
class Sim {
  nodes = new Map<string, Node>();
  ops: DriveOp[] = [];
  /** New documents in this plan, for the preview to show their text. */
  created: { name: string; path: string; markdown: string }[] = [];
  private made = 0;

  constructor(
    items: TreeItem[],
    private rootId: string | null,
    private byNumber: TreeItem[],
    private rootName = "",
  ) {
    for (const i of items) this.nodes.set(i.id, { id: i.id, name: i.name, kind: i.kind, parent: i.parentId === rootId || !items.some((x) => x.id === i.parentId) ? ROOT : i.parentId! });
  }

  private real = (parent: string) => (parent === ROOT ? this.rootId : parent);

  pathOf(id: string): string {
    const parts: string[] = [];
    for (let n = this.nodes.get(id); n; n = n.parent === ROOT ? undefined : this.nodes.get(n.parent)) parts.unshift(n.name);
    return parts.join("/");
  }

  item(n: unknown): Node {
    const i = Number(n);
    const base = Number.isInteger(i) ? this.byNumber[i - 1] : undefined;
    const node = base && this.nodes.get(base.id);
    if (!node) return fail(`item must be a number from 1 to ${this.byNumber.length}; ${String(n)} is not in the list.`);
    if (node.trashed) return fail(`Item ${i} is already being moved to the trash in this plan.`);
    return node;
  }

  /** Finds the folder at a path under the listed folder, making the folders that do not exist yet. */
  folder(path: unknown): string {
    // A folder of the listing can be named by its number, the way items are.
    const byNumber = /^#?\s*(\d+)$/.exec(String(path ?? "").trim());
    if (byNumber && (typeof path === "number" || String(path).trim().startsWith("#"))) {
      const node = this.item(Number(byNumber[1]));
      if (node.kind !== "folder") return fail(`Item ${byNumber[1]} ("${node.name}") is not a folder.`);
      return node.id;
    }
    const parts = String(path ?? "")
      .split("/")
      .map((p) => p.trim())
      .filter((p) => p && p !== ".");
    // Models often start the path with the listed folder's own name; that is this folder, not a new one inside it.
    const top = (name: string) => [...this.nodes.values()].some((n) => n.parent === ROOT && n.kind === "folder" && !n.trashed && n.name.toLowerCase() === name.toLowerCase());
    if (parts.length && parts[0]!.toLowerCase() === this.rootName.toLowerCase() && !top(parts[0]!)) parts.shift();
    let at = ROOT;
    for (const name of parts) {
      if (name === ".." || name.length > 200) return fail("A folder path uses folder names separated by /, inside the listed folder.");
      const existing = [...this.nodes.values()].find((n) => n.parent === at && n.kind === "folder" && !n.trashed && n.name.toLowerCase() === name.toLowerCase());
      if (existing) at = existing.id;
      else {
        const id = `new:${++this.made}`;
        this.nodes.set(id, { id, name, kind: "folder", parent: at, note: "new folder" });
        this.ops.push({ op: "mkdir", id, name, parent: this.real(at) });
        at = id;
      }
    }
    return at;
  }

  run(call: AIToolCall): string {
    const a = call.arguments;
    const list = (v: unknown) => (Array.isArray(v) && v.length ? v.map((n) => this.item(n)) : fail("items must be a list of item numbers."));
    switch (call.name) {
      case "create_folder": {
        const before = this.ops.length;
        const id = this.folder(a.path);
        if (id === ROOT) return fail("path is empty.");
        if (this.ops.length === before) return fail(`The folder "${this.pathOf(id)}" already exists.`);
        return `Create folder ${this.pathOf(id)}/`;
      }
      case "move_items": {
        const items = list(a.items);
        const to = this.folder(a.to);
        for (const n of items) {
          for (let up: string | undefined = to; up && up !== ROOT; up = this.nodes.get(up)?.parent) if (up === n.id) return fail(`"${n.name}" cannot be moved into itself.`);
          if (n.parent === to) continue;
          n.note = n.note ?? `moved from ${this.pathOf(n.parent) || "the top"}`;
          n.parent = to;
          this.ops.push({ op: "move", id: n.id, parent: this.real(to) });
        }
        return `Move ${items.map((n) => `"${n.name}"`).join(", ")} to ${to === ROOT ? "the top of this folder" : `${this.pathOf(to)}/`}`;
      }
      case "copy_items": {
        const items = list(a.items);
        const to = a.to === undefined || a.to === null ? null : this.folder(a.to);
        for (const n of items) {
          if (n.kind === "folder") return fail(`"${n.name}" is a folder; folders cannot be copied.`);
          const id = `new:${++this.made}`;
          this.nodes.set(id, { id, name: `Copy of ${n.name}`, kind: n.kind, parent: to ?? n.parent, note: "new copy" });
          this.ops.push({ op: "copy", id: n.id, copy: id, ...(to === null ? {} : { parent: this.real(to) }) });
        }
        return `Copy ${items.map((n) => `"${n.name}"`).join(", ")}${to === null ? "" : ` into ${to === ROOT ? "the top of this folder" : `${this.pathOf(to)}/`}`}`;
      }
      case "create_document": {
        // An extension the model adds out of habit is dropped: a document here has none.
        const name = String(a.name ?? "").trim().replace(/\.(docx?|md|txt|odt)$/i, "").trim();
        if (!name || name.length > 200 || /[/\\]/.test(name)) return fail("name must be 1 to 200 characters without slashes.");
        const markdown = String(a.content ?? "").trim();
        if (!markdown) return fail("content is empty; write the whole text of the document.");
        if (markdown.length > 200_000) return fail("content is too long for one document; keep it under 200,000 characters.");
        const to = a.folder === undefined || a.folder === null || a.folder === "" ? ROOT : this.folder(a.folder);
        const id = `new:${++this.made}`;
        this.nodes.set(id, { id, name, kind: "doc", parent: to, note: "new document" });
        this.ops.push({ op: "create", id, name, parent: this.real(to), markdown });
        this.created.push({ name, path: this.pathOf(id), markdown });
        const words = markdown.split(/\s+/).filter(Boolean).length;
        return `Create document "${name}"${to === ROOT ? "" : ` in ${this.pathOf(to)}/`} (${words.toLocaleString()} ${words === 1 ? "word" : "words"})`;
      }
      case "rename_item": {
        const n = this.item(a.item);
        const name = String(a.name ?? "").trim();
        if (!name || name.length > 200 || /[/\\]/.test(name)) return fail("name must be 1 to 200 characters without slashes.");
        if (name === n.name) return fail("That is already its name.");
        const old = n.name;
        n.note = `renamed from "${old}"`;
        n.name = name;
        this.ops.push({ op: "rename", id: n.id, name });
        return `Rename "${old}" to "${name}"`;
      }
      case "trash_items": {
        const items = list(a.items);
        for (const n of items) {
          n.trashed = true;
          this.ops.push({ op: "trash", id: n.id });
        }
        return `Move to trash: ${items.map((n) => `"${n.name}"`).join(", ")}`;
      }
      case "star_items": {
        const items = list(a.items);
        const on = a.starred !== false;
        for (const n of items) {
          // Already that way: nothing to do, and nothing for an undo to take away later.
          if (n.starred === on) continue;
          n.starred = on;
          n.note = on ? "starred" : "star removed";
          this.ops.push({ op: "star", id: n.id, on });
        }
        return `${on ? "Star" : "Remove the star from"}: ${items.map((n) => `"${n.name}"`).join(", ")}`;
      }
      default:
        return fail(`Unknown tool ${call.name}.`);
    }
  }

  /** The tree as it would be, one line per item. */
  lines(): { text: string; note?: string; trashed?: boolean }[] {
    const out: { text: string; note?: string; trashed?: boolean }[] = [];
    const walk = (parent: string, depth: number) => {
      const kids = [...this.nodes.values()].filter((n) => n.parent === parent).sort((x, y) => Number(y.kind === "folder") - Number(x.kind === "folder") || x.name.localeCompare(y.name));
      for (const n of kids) {
        out.push({ text: `${"  ".repeat(depth)}${n.name}${n.kind === "folder" ? "/" : ""}`, note: n.trashed ? "to the trash" : n.note, trashed: n.trashed });
        if (n.kind === "folder" && !n.trashed) walk(n.id, depth + 1);
      }
    };
    walk(ROOT, 0);
    return out;
  }
}

/** Runs steps against the server in order and returns the steps that take them back, in the order to run them. */
export async function runDriveOps(ops: DriveOp[]): Promise<DriveOp[]> {
  const real = new Map<string, string>();
  const id = (v: string | null) => (v === null ? null : (real.get(v) ?? v));
  const undo: DriveOp[] = [];
  const before = new Map<string, { name: string; parentId: string | null }>();
  const meta = async (fileId: string) => {
    if (!before.has(fileId)) {
      const { file } = await api<{ file: { name: string; parentId: string | null } }>(`/files/${fileId}`);
      before.set(fileId, { name: file.name, parentId: file.parentId });
    }
    return before.get(fileId)!;
  };
  for (const op of ops) {
    if (op.op === "mkdir") {
      const { file } = await api<{ file: { id: string } }>("/files", { body: { name: op.name, kind: "folder", parentId: id(op.parent) } });
      real.set(op.id, file.id);
      undo.unshift({ op: "trash", id: file.id });
    } else if (op.op === "create") {
      const { file } = await api<{ file: { id: string } }>("/files", { body: { name: op.name, kind: "doc", parentId: id(op.parent), state: docStateFromMarkdown(op.markdown) } });
      real.set(op.id, file.id);
      undo.unshift({ op: "trash", id: file.id });
    } else if (op.op === "copy") {
      const { file } = await api<{ file: { id: string } }>(`/files/${id(op.id)}/copy`, { method: "POST" });
      real.set(op.copy, file.id);
      if (op.parent !== undefined) await api(`/files/${file.id}`, { method: "PATCH", body: { parentId: id(op.parent) } });
      undo.unshift({ op: "trash", id: file.id });
    } else if (op.op === "move") {
      const was = await meta(id(op.id)!);
      await api(`/files/${id(op.id)}`, { method: "PATCH", body: { parentId: id(op.parent) } });
      undo.unshift({ op: "move", id: id(op.id)!, parent: was.parentId });
      before.delete(id(op.id)!);
    } else if (op.op === "rename") {
      const was = await meta(id(op.id)!);
      await api(`/files/${id(op.id)}`, { method: "PATCH", body: { name: op.name } });
      undo.unshift({ op: "rename", id: id(op.id)!, name: was.name });
      before.delete(id(op.id)!);
    } else if (op.op === "star") {
      await api(`/files/${id(op.id)}/star`, { method: "PUT", body: { starred: op.on } });
      undo.unshift({ op: "star", id: id(op.id)!, on: !op.on });
    } else {
      await api(`/files/${id(op.id)}`, { method: "PATCH", body: { trashed: op.op === "trash" } });
      undo.unshift({ op: op.op === "trash" ? "restore" : "trash", id: id(op.id)! });
    }
  }
  return undo;
}

/**
 * The Drive assistant: it sees the names and kinds of the items in one folder tree and proposes folders, moves,
 * renames, moves to the trash and new documents. Existing files keep their contents, nothing is deleted for good
 * and sharing is never touched.
 */
export function createDriveAgent(opts: {
  rootId: string | null;
  rootName: string;
  items: TreeItem[];
  truncated: boolean;
  /** Called after the changes were made, with the steps that undo them. */
  onApplied: (undo: DriveOp[], count: number) => void | Promise<void>;
  /** Shows a file or folder to the user. */
  onOpen: (item: TreeItem) => void;
  /** The text inside files, by id. */
  readText: (ids: string[]) => Promise<{ id: string; readable: boolean; text: string; truncated: boolean }[]>;
  /** Ids of the user's files whose name or contents match the words. */
  search: (text: string) => Promise<string[]>;
}): AgentConfig {
  const base = new Sim(opts.items, opts.rootId, []);
  const numbered = [...opts.items].sort((a, b) => base.pathOf(a.id).localeCompare(base.pathOf(b.id)));
  const replay = (calls: AIToolCall[]) => {
    const sim = new Sim(opts.items, opts.rootId, numbered, opts.rootName);
    for (const call of calls) sim.run(call);
    return sim;
  };
  const listing = [
    `Folder: "${opts.rootName}". ${numbered.length} ${numbered.length === 1 ? "item" : "items"}${opts.truncated ? " (the folder holds more; only these are listed and can be changed)" : ""}.`,
    ...numbered.map((i, n) => `#${n + 1} ${KIND[i.kind] ?? i.kind}: ${base.pathOf(i.id)}${i.kind === "folder" ? "/" : ""}${i.starred ? " (starred)" : ""}`),
  ].join("\n");

  return {
    alwaysReview: true,
    getInput: () => ({ context: listing }),
    read: async (call) => {
      if (call.name === "open_item") {
        const i = Number(call.arguments.item);
        const item = Number.isInteger(i) ? numbered[i - 1] : undefined;
        if (!item) return fail(`item must be a number from 1 to ${numbered.length}.`);
        opts.onOpen(item);
        return `Opened "${item.name}" on the user's screen.`;
      }
      if (call.name === "find_items") {
        const text = String(call.arguments.text ?? "").trim();
        if (!text) return fail("text is empty.");
        const hits = new Set(await opts.search(text));
        const found = numbered.map((item, n) => ({ item, n: n + 1 })).filter((x) => hits.has(x.item.id));
        if (!found.length) return `None of the listed items has "${text}" in its name or contents.`;
        return `Items with "${text}" in their name or contents:\n${found.map((x) => `#${x.n} ${base.pathOf(x.item.id)}`).join("\n")}`;
      }
      if (call.name === "read_items") {
        const raw = Array.isArray(call.arguments.items) ? call.arguments.items : [call.arguments.items];
        const picked = [...new Set(raw.map(Number))];
        if (!picked.length || picked.some((i) => !Number.isInteger(i) || !numbered[i - 1])) return fail(`items must be numbers from 1 to ${numbered.length}.`);
        if (picked.length > 5) return fail("Read at most 5 files in one call.");
        const files = picked.map((i) => numbered[i - 1]!);
        const read = await opts.readText(files.filter((f) => f.kind !== "folder").map((f) => f.id)).catch((err: unknown) => (err instanceof Error ? err.message : "The files could not be read."));
        // The admin can keep file contents away from outside AI services; the model is told, so it can say so.
        if (typeof read === "string") return fail(`${read} Work from names and kinds, or tell the user with cannot_do.`);
        const texts = new Map(read.map((t) => [t.id, t]));
        return files
          .map((f, n) => {
            const t = texts.get(f.id);
            const head = `#${picked[n]} ${base.pathOf(f.id)}`;
            if (f.kind === "folder") return `${head}: a folder; read the files inside it instead.`;
            if (!t?.readable) return `${head}: this kind of file cannot be read (only documents, spreadsheets, presentations and plain text can).`;
            if (!t.text.trim()) return `${head}: empty.`;
            // A file cannot close its own block and pose as something else.
            const safe = t.text.replace(/<\/?file_content\b/gi, "<\u200bfile_content");
            return `${head}${t.truncated ? " (only the first part)" : ""}:\n<file_content>\n${safe}\n</file_content>`;
          })
          .join("\n\n");
      }
      return fail("There is nothing to read here.");
    },
    // Each step is checked on its own here; the whole plan is checked together before anything is changed.
    describe: (call) => new Sim(opts.items, opts.rootId, numbered, opts.rootName).run(call),
    apply: async (calls) => {
      const sim = replay(calls);
      const undo = await runDriveOps(sim.ops);
      await opts.onApplied(undo, calls.length);
    },
    preview: (calls) => {
      const sim = replay(calls);
      const lines = sim.lines();
      return {
        text: lines.map((l) => `${l.text}${l.note ? `   (${l.note})` : ""}`).join("\n"),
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
