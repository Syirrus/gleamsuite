"use client";
import * as React from "react";
import { FilePlus2, Languages } from "lucide-react";
import { TRANSLATE_LINKED_TOOL, docBlockTexts, fileHref } from "@gleamsuite/core";
import { isFileStep, withFileSteps, type FileStep, type MadeFile } from "@gleamsuite/core/agent";
import { api } from "@/lib/api";
import type { Collab } from "@/lib/collab";
import { startHandoffs } from "@/lib/handoff";
import type { AgentConfig } from "./EditorChrome";

/** Where to go for a file that was just made; work for its own assistant waits there. */
const hrefOf = ({ id, kind, name, text, translate }: MadeFile) => (translate ? `/docs/${id}?translate=1` : ((text && startHandoffs([{ id, kind, name, text }])) || fileHref({ id, kind })));

/** Gives a file's assistant its tools for other files (see `withFileSteps`), with what the person sees of them. */
export function withFileTools(inner: AgentConfig, { collab, go }: { collab: Collab; go: (href: string) => void }): AgentConfig {
  const tools = withFileSteps(
    inner,
    {
      api,
      file: { id: collab.fileId, kind: collab.file.kind },
      parentId: () => (collab.role === "owner" ? collab.file.parentId : null),
      blocks: () => docBlockTexts(collab.doc),
    },
    (file) => go(hrefOf(file)),
  );
  const { preview } = tools;
  return {
    ...tools,
    preview: preview && ((calls) => {
      const steps = tools.otherSteps(calls);
      const seen = preview(calls);
      if (!steps.length) return seen;
      return {
        ...seen,
        view: (
          <>
            <FileSteps steps={steps} unchanged={calls.every(isFileStep) ? (collab.file.kind === "doc" ? "document" : collab.file.kind === "sheet" ? "spreadsheet" : "presentation") : undefined} />
            {seen.view}
          </>
        ),
      };
    }),
  };
}

function FileSteps({ steps, unchanged }: { steps: FileStep[]; unchanged?: string }) {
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
