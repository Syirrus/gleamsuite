import { CREATE_FILE_TOOL, FILE_TOOLS, TRANSLATE_LINKED_TOOL, type AIToolCall, type FileKind } from "../index";
import { handoffText } from "./drive";
import type { AgentTools, CallApi } from "./host";

/*
 * A file's assistant can also make another file from the one it is in: a changed copy, a blank file of another kind that
 * its own assistant then fills, and in Docs a linked translation. This file's own edits stay with its own tools; the
 * steps for other files always wait for the person, and are made after them.
 */

const KINDS: Record<string, FileKind> = { document: "doc", spreadsheet: "sheet", presentation: "slides" };
const KIND_WORD: Record<string, string> = { doc: "document", sheet: "spreadsheet", slides: "presentation" };

export const isFileStep = (call: AIToolCall) => FILE_TOOLS.includes(call.name);

/** A file that such a step made. */
export interface MadeFile {
  id: string;
  kind: FileKind;
  name: string;
  /** What its own assistant is to do in it; empty when nothing. */
  text: string;
  /** Its text is still to be translated, which begins once it is opened. */
  translate?: true;
}

export interface FileStep {
  call: AIToolCall;
  summary: string;
  /** What else the person is told of it. */
  detail: string;
  /** Makes the file. With an id, a second try after a break finds the one there is. */
  run: (id?: string) => Promise<MadeFile>;
}

export interface FileStepsHost {
  api: CallApi;
  file: { id: string; kind: FileKind };
  /** The folder next to it, when the person owns the file, as for copies; null for the top of their Drive. */
  parentId: () => string | null;
  /** The text of each block of this document, which a translation is later compared with. */
  blocks: () => string[];
}

export interface FileStepTools extends AgentTools {
  otherSteps: (calls: AIToolCall[]) => FileStep[];
}

const fail = (message: string): never => {
  throw new Error(message);
};

function stepOf(host: FileStepsHost, call: AIToolCall): FileStep {
  const a = call.arguments;
  const { api, file } = host;
  const here = KIND_WORD[file.kind] ?? "file";
  if (call.name === TRANSLATE_LINKED_TOOL) {
    if (file.kind !== "doc") fail("Only documents can be translated into a linked document.");
    const language = String(a.language ?? "").trim();
    if (language.length < 2 || language.length > 40) fail("language must be the name of one language, for example Serbian.");
    return {
      call,
      summary: `Translate this document into ${language} as a new, linked document`,
      detail: "This document stays as it is. The translation opens and is written there, and can be brought up to date when this document changes.",
      run: async (id) => {
        const made = await api<{ id: string; name: string }>(`/files/${file.id}/translate`, { body: { language, blocks: host.blocks(), ...(id ? { id } : {}) } });
        return { id: made.id, kind: "doc", name: made.name, text: "", translate: true };
      },
    };
  }
  if (call.name !== CREATE_FILE_TOOL) fail(`Unknown tool ${call.name}.`);
  const name = String(a.name ?? "").trim().replace(/\.(docx?|xlsx?|pptx?|md|txt|csv|odt|ods|odp)$/i, "").trim();
  if (!name || name.length > 200 || /[/\\]/.test(name)) fail("name must be 1 to 200 characters without slashes.");
  const from = a.from === "blank" ? "blank" : a.from === "copy" ? "copy" : fail('from must be "copy" or "blank".');
  const kind: FileKind = from === "copy" ? file.kind : (KINDS[String(a.kind ?? "")] ?? fail('kind must be "document", "spreadsheet" or "presentation" for a blank file.'));
  const request = String(a.request ?? "").trim().slice(0, 4_000);
  const material = from === "blank" ? String(a.material ?? "").trim().slice(0, 30_000) : "";
  if (from === "blank" && !request && !material) fail("A blank file needs a request for its assistant, with the material it needs; otherwise it stays empty.");
  return {
    call,
    summary: from === "copy" ? `Make a copy of this ${here} called "${name}"` : `Make a new ${KIND_WORD[kind]!} called "${name}"`,
    detail: request
      ? `Then it opens and its assistant is asked: ${request.length > 240 ? `${request.slice(0, 240)}…` : request}`
      : `Then it opens. This ${here} stays as it is.`,
    run: async (wanted) => {
      const as = wanted ? { id: wanted } : {};
      let id: string;
      if (from === "copy") {
        ({ file: { id } } = await api<{ file: { id: string } }>(`/files/${file.id}/copy`, { method: "POST", ...(wanted ? { body: as } : {}) }));
        await api(`/files/${id}`, { method: "PATCH", body: { name } });
      } else {
        ({ file: { id } } = await api<{ file: { id: string } }>("/files", { body: { ...as, name, kind, parentId: host.parentId() } }));
      }
      // What this file was made from is behind the new one too. A copy takes that along by itself.
      if (from === "blank") await api(`/files/${id}/research`, { body: { from: file.id } }).catch(() => {});
      return { id, kind, name, text: request ? handoffText(request, material) : "" };
    },
  };
}

/** Adds the tools for other files to a file's own. `onMade` hears of each file that was made. */
export function withFileSteps<T extends AgentTools>(inner: T, host: FileStepsHost, onMade: (file: MadeFile) => void | Promise<void>): T & FileStepTools {
  const here = KIND_WORD[host.file.kind] ?? "file";
  const own = (calls: AIToolCall[]) => calls.filter((c) => !isFileStep(c));
  const otherSteps = (calls: AIToolCall[]) => calls.filter(isFileStep).map((c) => stepOf(host, c));
  const mine = <R>(calls: AIToolCall[], fn: ((calls: AIToolCall[]) => R) | undefined, none: R): R => (fn && !isFileStep(calls.at(-1)!) ? fn(own(calls)) : none);
  const { validate, recorded, replaces, gaps, preview, check, complete } = inner;
  return {
    ...inner,
    otherSteps,
    complete: complete && ((call, files) => (isFileStep(call) ? Promise.resolve(call) : complete(call, files))),
    describe: (call, earlier = []) => (isFileStep(call) ? stepOf(host, call).summary : inner.describe(call, own(earlier))),
    mustReview: (calls) => calls.some(isFileStep) || !!inner.mustReview?.(calls),
    validate: (calls) => {
      if (calls.filter(isFileStep).length > 1 && isFileStep(calls.at(-1)!)) fail("Only one new file can be made per request. Propose the rest in a later request, and say so in your reply.");
      mine(calls, validate, undefined);
    },
    recorded: (calls) => mine(calls, recorded, ""),
    replaces: (calls) => {
      const at = mine(calls, replaces, -1);
      return at < 0 ? -1 : calls.indexOf(own(calls)[at]!);
    },
    gaps: gaps && ((calls) => (own(calls).length ? gaps(own(calls)) : null)),
    preview: preview && ((calls) => {
      const notes = otherSteps(calls).map((s) => `${s.summary}. ${s.detail}`.trim());
      if (!own(calls).length) return { text: `This ${here} stays unchanged. Also proposed: ${notes.join(" ")}` };
      const base = preview(own(calls));
      return notes.length ? { ...base, text: `${base.text}\n\nAlso proposed: ${notes.join(" ")}` } : base;
    }),
    check: check && ((calls) => (own(calls).length ? check(own(calls)) : Promise.resolve(null))),
    apply: async (calls) => {
      // This file's edits first: if they cannot be made, no new file is made either.
      if (own(calls).length) await inner.apply(own(calls));
      for (const step of otherSteps(calls)) await onMade(await step.run());
    },
  };
}
