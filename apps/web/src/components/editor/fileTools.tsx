"use client";
import * as React from "react";
import { FilePlus2, Languages } from "lucide-react";
import { CREATE_FILE_TOOL, FILE_TOOLS, TRANSLATE_LINKED_TOOL, docBlockTexts, fileHref, type AIToolCall, type FileKind } from "@gleamsuite/core";
import { api } from "@/lib/api";
import type { Collab } from "@/lib/collab";
import { handoffText, startHandoffs } from "@/lib/handoff";
import type { AgentConfig } from "./EditorChrome";

/**
 * Gives a file's assistant its tools for other files: a new file made from this one (a changed copy, or a blank file
 * of another kind) that its own assistant then works on, and in Docs a linked translation. This file's own edits are
 * left to the editor's agent; the steps for other files are always reviewed and run after them.
 */

const KINDS: Record<string, FileKind> = { document: "doc", spreadsheet: "sheet", presentation: "slides" };
const KIND_WORD: Record<string, string> = { doc: "document", sheet: "spreadsheet", slides: "presentation" };
const isFileStep = (call: AIToolCall) => FILE_TOOLS.includes(call.name);

interface Step {
  call: AIToolCall;
  summary: string;
  /** Shown in the preview under the summary. */
  detail?: string;
  run: () => Promise<string>;
}

function fail(message: string): never {
  throw new Error(message);
}

/** Wraps an editor's agent. `count` is kept by the caller so it survives the editor building a new agent. */
export function withFileTools(
  inner: AgentConfig,
  ctx: { collab: Collab; count: { current: number }; go: (href: string) => void },
): AgentConfig {
  const { collab } = ctx;
  const here = KIND_WORD[collab.file.kind] ?? "file";

  const step = (call: AIToolCall): Step => {
    const a = call.arguments;
    if (call.name === TRANSLATE_LINKED_TOOL) {
      if (collab.file.kind !== "doc") fail("Only documents can be translated into a linked document.");
      const language = String(a.language ?? "").trim();
      if (language.length < 2 || language.length > 40) fail("language must be the name of one language, for example Serbian.");
      return {
        call,
        summary: `Translate this document into ${language} as a new, linked document`,
        detail: "This document stays as it is. The translation opens and is written there, and can be brought up to date when this document changes.",
        run: async () => {
          const made = await api<{ id: string }>(`/files/${collab.fileId}/translate`, { body: { language, blocks: docBlockTexts(collab.doc) } });
          return `/docs/${made.id}?translate=1`;
        },
      };
    }
    if (call.name !== CREATE_FILE_TOOL) fail(`Unknown tool ${call.name}.`);
    const name = String(a.name ?? "").trim().replace(/\.(docx?|xlsx?|pptx?|md|txt|csv|odt|ods|odp)$/i, "").trim();
    if (!name || name.length > 200 || /[/\\]/.test(name)) fail("name must be 1 to 200 characters without slashes.");
    const from = a.from === "blank" ? "blank" : a.from === "copy" ? "copy" : fail('from must be "copy" or "blank".');
    const kind: FileKind = from === "copy" ? collab.file.kind : (KINDS[String(a.kind ?? "")] ?? fail('kind must be "document", "spreadsheet" or "presentation" for a blank file.'));
    const request = String(a.request ?? "").trim().slice(0, 4_000);
    const material = from === "blank" ? String(a.material ?? "").trim().slice(0, 30_000) : "";
    if (from === "blank" && !request && !material) fail("A blank file needs a request for its assistant, with the material it needs; otherwise it stays empty.");
    const word = KIND_WORD[kind]!;
    return {
      call,
      summary: from === "copy" ? `Make a copy of this ${here} called "${name}"` : `Make a new ${word} called "${name}"`,
      detail: request
        ? `Then it opens and its assistant is asked: ${request.length > 240 ? `${request.slice(0, 240)}…` : request}`
        : `Then it opens. This ${here} stays as it is.`,
      run: async () => {
        let id: string;
        if (from === "copy") {
          ({ file: { id } } = await api<{ file: { id: string } }>(`/files/${collab.fileId}/copy`, { method: "POST" }));
          await api(`/files/${id}`, { method: "PATCH", body: { name } });
        } else {
          // Next to this file when the user owns it, as copies are; otherwise at the top of their Drive.
          const parentId = collab.role === "owner" ? collab.file.parentId : null;
          ({ file: { id } } = await api<{ file: { id: string } }>("/files", { body: { name, kind, parentId } }));
        }
        // What this file was made from is behind the new one too. A copy takes that along by itself.
        if (from === "blank") await api(`/files/${id}/research`, { body: { from: collab.fileId } }).catch(() => {});
        if (!request) return fileHref({ id, kind });
        return startHandoffs([{ id, kind, name, text: handoffText(request, material) }]) ?? fileHref({ id, kind });
      },
    };
  };

  const split = (calls: AIToolCall[]) => ({ own: calls.filter((c) => !isFileStep(c)), other: calls.filter(isFileStep) });

  return {
    ...inner,
    getInput: () => {
      ctx.count.current = 0;
      return inner.getInput();
    },
    describe: (call) => {
      if (!isFileStep(call)) return inner.describe(call);
      if (ctx.count.current >= 1) fail("Only one new file can be made per request. Propose the rest in a later request, and say so in your reply.");
      const s = step(call);
      ctx.count.current++;
      return s.summary;
    },
    mustReview: (calls) => calls.some(isFileStep) || !!inner.mustReview?.(calls),
    preview: inner.preview
      ? (calls) => {
          const { own, other } = split(calls);
          const steps = other.map(step);
          const notes = steps.map((s) => `${s.summary}. ${s.detail ?? ""}`.trim());
          if (!own.length) {
            return {
              text: `This ${here} stays unchanged. Also proposed: ${notes.join(" ")}`,
              view: <FileSteps steps={steps} unchanged={here} />,
            };
          }
          const base = inner.preview!(own);
          return {
            ...base,
            text: steps.length ? `${base.text}\n\nAlso proposed: ${notes.join(" ")}` : base.text,
            view: steps.length ? (
              <>
                <FileSteps steps={steps} />
                {base.view}
              </>
            ) : (
              base.view
            ),
          };
        }
      : undefined,
    check: inner.check ? (calls) => inner.check!(split(calls).own) : undefined,
    apply: async (calls) => {
      const { own, other } = split(calls);
      // This file's edits first: if they cannot be applied, no new file is made either.
      if (own.length) await inner.apply(own);
      const steps = other.map(step);
      let href: string | null = null;
      for (const s of steps) href = await s.run();
      if (href) ctx.go(href);
    },
  };
}

function FileSteps({ steps, unchanged }: { steps: Step[]; unchanged?: string }) {
  return (
    <div className="mb-3 space-y-2">
      {steps.map((s, i) => (
        <div key={i} className="flex gap-3 rounded-md border border-accent/40 bg-accent/5 p-3 text-sm">
          {s.call.name === TRANSLATE_LINKED_TOOL ? <Languages size={18} className="mt-0.5 shrink-0 text-accent" /> : <FilePlus2 size={18} className="mt-0.5 shrink-0 text-accent" />}
          <div className="min-w-0">
            <p className="font-medium">{s.summary}</p>
            {s.detail && <p className="mt-0.5 text-muted">{s.detail}</p>}
          </div>
        </div>
      ))}
      {unchanged && <p className="text-xs text-muted">Nothing changes in this {unchanged}. Nothing has been applied yet.</p>}
    </div>
  );
}
