"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import type { Editor } from "@tiptap/react";
import { ChevronDown, Languages } from "lucide-react";
import { Button, Dialog, Field, IconButton, Input, Menu, Select, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import type { Collab } from "@/lib/collab";
import { LANGUAGES, blockTexts, diffBlocks, diffCount, fetchBlockTexts, translateDocument, updateRequest, type BlockDiff } from "./translate";

interface Info {
  language: string | null;
  translated: boolean;
  source: { id: string; name: string } | null;
  sourceBlocks: string[] | null;
  versions: { id: string; name: string; language: string | null; behind: boolean }[];
}

export interface TranslationUI {
  /** Opens the "Translate into" dialog; in a translation, opens the original with that dialog. */
  start: () => void;
  /** The File menu's label for start. */
  startLabel: string;
  /** The Translate button for the title row; null in a translation, which is translated from its original. */
  button: React.ReactNode;
  /** The language switcher; null for documents with no translations. */
  chip: React.ReactNode;
  /** Notices above the page: translating, not translated yet, or the original has changed. */
  banner: React.ReactNode;
  dialog: React.ReactNode;
}

/**
 * Linked translations of a document: making one, hopping between languages, and bringing a translation up to
 * date when its original changes. Documents with no translations show none of this.
 */
export function useTranslation(collab: Collab | null, editor: Editor | null): TranslationUI {
  const router = useRouter();
  const toast = useToast();
  const fileId = collab?.fileId;
  const canEdit = !!collab && !collab.readOnly;
  const [info, setInfo] = React.useState<Info | null>(null);
  const [open, setOpen] = React.useState(false);
  const [language, setLanguage] = React.useState("English");
  const [other, setOther] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [behind, setBehind] = React.useState<{ diff: BlockDiff; now: string[] } | null>(null);
  /** The assistant has been handed the changes; applying them marks the translation as up to date. */
  const [handed, setHanded] = React.useState(false);
  const stop = React.useRef<AbortController | null>(null);

  const load = React.useCallback(async () => {
    if (!fileId) return;
    try {
      setInfo(await api<Info>(`/files/${fileId}/translation`));
    } catch {
      setInfo(null);
    }
  }, [fileId]);
  React.useEffect(() => void load(), [load]);

  // A translation checks, when it is opened, whether its original has changed since it was last brought up to date.
  React.useEffect(() => {
    setBehind(null);
    if (!info?.translated || !info.source || !info.sourceBlocks || !canEdit) return;
    let gone = false;
    fetchBlockTexts(info.source.id)
      .then((now) => {
        const diff = diffBlocks(info.sourceBlocks!, now);
        if (!gone && diffCount(diff)) setBehind({ diff, now });
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [info, canEdit]);

  const markSynced = React.useCallback(
    async (blocks?: string[]) => {
      if (!fileId) return;
      try {
        await api(`/files/${fileId}/translation/synced`, { method: "PUT", body: blocks ? { blocks } : {} });
        setHanded(false);
        await load();
      } catch (err) {
        toast(errorMessage(err), "error");
      }
    },
    [fileId, load, toast],
  );

  React.useEffect(() => {
    if (!handed || !behind) return;
    const applied = () => void markSynced(behind.now);
    // The assistant finished without changing anything (a question, a failure, nothing to do): offer the buttons again.
    const done = (e: Event) => {
      if (!(e as CustomEvent<{ applied: boolean }>).detail?.applied) setHanded(false);
    };
    window.addEventListener("gs:ai-applied", applied);
    window.addEventListener("gs:ai-done", done);
    return () => {
      window.removeEventListener("gs:ai-applied", applied);
      window.removeEventListener("gs:ai-done", done);
    };
  }, [handed, behind, markSynced]);

  const translate = React.useCallback(async () => {
    if (!editor || !fileId || !info?.language) return;
    const abort = new AbortController();
    stop.current = abort;
    setProgress({ done: 0, total: 0 });
    try {
      const result = await translateDocument(editor, info.language, fileId, (done, total) => setProgress({ done, total }), abort.signal);
      await markSynced();
      toast(
        result.skipped
          ? `Translated into ${info.language}. ${result.skipped} ${result.skipped === 1 ? "part was" : "parts were"} left as they were (pictures, very long tables, or parts the model could not handle).`
          : `Translated into ${info.language}`,
      );
    } catch (err) {
      if (abort.signal.aborted) toast("Stopped. The parts already translated stay; choose Translate now to carry on from the start.");
      else toast(`The translation stopped: ${errorMessage(err)}`, "error");
    } finally {
      setProgress(null);
      stop.current = null;
    }
  }, [editor, fileId, info, markSynced, toast]);

  // Sent here from one of this document's translations to make another language.
  React.useEffect(() => {
    if (!info || info.source || !collab) return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("languages")) return;
    window.history.replaceState(null, "", window.location.pathname);
    setOpen(true);
  }, [info, collab]);

  // A fresh copy opened from "Translate into" starts by itself.
  const auto = React.useRef(false);
  React.useEffect(() => {
    if (auto.current || !editor || !canEdit || !info?.language || info.translated) return;
    if (!new URLSearchParams(window.location.search).has("translate")) return;
    auto.current = true;
    window.history.replaceState(null, "", window.location.pathname);
    // The copy's content arrives with the first sync; give the editor a moment to hold it.
    const timer = setTimeout(() => void translate(), 400);
    return () => clearTimeout(timer);
  }, [editor, canEdit, info, translate]);

  const create = async () => {
    const lang = (language === "other" ? other : language).trim();
    if (!collab || lang.length < 2) return;
    setBusy(true);
    try {
      const made = await api<{ id: string }>(`/files/${collab.fileId}/translate`, { body: { language: lang, blocks: blockTexts(collab.doc) } });
      router.push(`/docs/${made.id}?translate=1`);
    } catch (err) {
      toast(errorMessage(err), "error");
      setBusy(false);
    }
  };

  const bar = "no-print flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-accent/10 px-4 py-2 text-sm";
  let banner: React.ReactNode = null;
  if (progress) {
    banner = (
      <div className={bar} role="status">
        <span className="gs-pulse size-1.5 shrink-0 rounded-full bg-accent" />
        <span className="min-w-0 flex-1">
          Translating into {info?.language}
          {progress.total ? `: ${progress.done} of ${progress.total} parts` : "…"}
        </span>
        <Button size="sm" onClick={() => stop.current?.abort()}>
          Stop
        </Button>
      </div>
    );
  } else if (info?.language && !info.translated && canEdit) {
    banner = (
      <div className={bar}>
        <span className="min-w-0 flex-1">This copy has not been translated into {info.language} yet.</span>
        <Button size="sm" variant="primary" disabled={!editor} onClick={() => void translate()}>
          Translate now
        </Button>
      </div>
    );
  } else if (behind && info?.source && info.language) {
    const n = diffCount(behind.diff);
    banner = (
      <div className={bar}>
        <span className="min-w-0 flex-1">
          {handed
            ? "The assistant is updating the translation. When it finishes, this translation is marked up to date. Undo takes the changes back."
            : `The original, "${info.source.name}", changed in ${n} ${n === 1 ? "paragraph" : "paragraphs"} since this translation was last updated.`}
        </span>
        {!handed && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              window.dispatchEvent(new CustomEvent("gs:ai-ask", { detail: { text: updateRequest(behind.diff, info.language!, info.source!.name), auto: true, carried: { uses: [info.source!.id] } } }));
              setHanded(true);
            }}
          >
            Update translation
          </Button>
        )}
        <Button size="sm" variant="ghost" title="Stops this notice without changing the translation" onClick={() => void markSynced(behind.now)}>
          Mark as up to date
        </Button>
      </div>
    );
  }

  const chip =
    info && info.versions.length > 1 ? (
      <Menu
        trigger={
          <Button variant="ghost" size="sm" title="Other languages of this document">
            <Languages size={14} /> {info.language ?? "Original"}
            {info.versions.some((v) => v.behind) && <span className="size-1.5 rounded-full bg-danger" aria-label="A translation is behind the original" />}
            <ChevronDown size={12} />
          </Button>
        }
        items={info.versions.map((v) => ({
          label: `${v.language ?? "Original"}${v.behind ? " (behind)" : ""}: ${v.name}`,
          disabled: v.id === fileId,
          onSelect: () => router.push(`/docs/${v.id}`),
        }))}
      />
    ) : null;

  const dialog = (
    <Dialog
      open={open}
      onClose={() => setOpen(false)}
      title="Translate into a linked document"
      width="max-w-md"
      footer={
        <>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="primary" disabled={busy || (language === "other" && other.trim().length < 2)} onClick={() => void create()}>
            {busy ? "Creating…" : "Translate"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted">
          A new document is made beside this one and translated by the AI. This document is not changed. When you edit this original later,
          the translation offers to update the paragraphs that changed.
        </p>
        <Field label="Language">
          <Select value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGES.map((l) => (
              <option key={l}>{l}</option>
            ))}
            <option value="other">Another language…</option>
          </Select>
        </Field>
        {language === "other" && (
          <Field label="Which language?">
            <Input autoFocus value={other} maxLength={40} onChange={(e) => setOther(e.target.value)} placeholder="for example Swiss German" />
          </Field>
        )}
      </div>
    </Dialog>
  );

  const button =
    collab && info && !info.source ? (
      <IconButton label="Translate into a linked document" active={open} onClick={() => setOpen(true)}>
        <Languages size={17} />
      </IconButton>
    ) : null;

  // A translation is translated from its original, so every language follows the same text.
  const source = info?.source;
  const start = source ? () => router.push(`/docs/${source.id}?languages=1`) : () => setOpen(true);
  const startLabel = source ? `Translate the original ("${source.name}")` : "Translate into a linked document";

  return { start, startLabel, button, chip, banner, dialog };
}
