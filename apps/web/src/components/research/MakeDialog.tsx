"use client";
import * as React from "react";
import { MAKE_FROM_RESEARCH, type FileKind } from "@gleamsuite/core";
import { Button, Dialog, Input, Textarea, useToast } from "@gleamsuite/ui";
import { useJobs } from "@/components/jobs/JobsHost";
import { api, errorMessage } from "@/lib/api";
import { linkResearch } from "@/lib/research";

export const MAKES = {
  doc: { label: "Document", title: "New document from this research" },
  sheet: { label: "Spreadsheet", title: "New spreadsheet from this research" },
  slides: { label: "Presentation", title: "New presentation from this research" },
} as const;

/** A new file from research: its name, and what its assistant should make of it. The person sees it before it is kept. */
export function MakeDialog({ research, kind, onClose }: { research: { id: string; title: string }; kind: keyof typeof MAKES; onClose: () => void }) {
  const toast = useToast();
  const jobs = useJobs();
  const [name, setName] = React.useState(research.title);
  const [ask, setAsk] = React.useState<string>(MAKE_FROM_RESEARCH[kind]);
  const [busy, setBusy] = React.useState(false);
  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim() || !ask.trim()) return;
    setBusy(true);
    try {
      const { file } = await api<{ file: { id: string; name: string; kind: FileKind } }>("/files", { body: { name: name.trim(), kind } });
      // Its assistant has the answers and sources at hand because the file goes with the research.
      await linkResearch([research.id], file.id);
      onClose();
      jobs?.startHandoffs([{ id: file.id, kind, name: file.name, text: ask.trim() }], true);
    } catch (err) {
      toast(errorMessage(err), "error");
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={MAKES[kind].title}>
      <form onSubmit={(e) => void make(e)} className="space-y-4">
        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">Name</span>
          <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">What should it be?</span>
          <Textarea rows={5} value={ask} onChange={(e) => setAsk(e.target.value)} />
        </label>
        <p className="text-xs text-muted">The assistant works from the answers and sources in “{research.title}”. You see what it wrote before it goes into the file.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !name.trim() || !ask.trim()}>
            Create
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
