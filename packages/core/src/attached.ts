/** Drive files attached to a request as reference material, and how they are taken off again. */

import type { ScanProgress } from "./scans";

/** The most files that go with one request, and so the most things that can be attached. */
export const MAX_ATTACHED = 12;

/** Why a PDF gives no text, as a short reason for the model. */
export const PDF_TROUBLE = {
  scan: "the PDF has hardly any text in it; its pages are probably scans, which are pictures",
  locked: "the PDF is locked with a password",
  broken: "the PDF is damaged or is not really a PDF",
  large: "the PDF is too large to read",
  slow: "the PDF took too long to read",
} as const;
export type PdfTrouble = keyof typeof PDF_TROUBLE;

/** What the server says about one attached file. */
export interface AIReferenceInfo {
  id: string;
  name: string;
  kind: string;
  /** False when the file's content cannot be read as text (a picture, a scanned PDF, an Office upload). */
  readable: boolean;
  /** Why it cannot be read, when there is more to say than its kind. */
  why?: PdfTrouble;
  /** For a PDF: how many pages it has. */
  pages?: number;
  /** For a PDF with pages that are pictures: how far reading them is. */
  scan?: ScanProgress;
  words: number;
  /** Only the first part is sent because the file is long. */
  truncated: boolean;
  /** The attached folder this file is in, if any. */
  folderId?: string;
}

/** The text of a file that the Drive assistant reads. */
export interface FileRead {
  id: string;
  readable: boolean;
  text: string;
  truncated: boolean;
  pages?: number;
  scan?: ScanProgress;
  /** Pages that are pictures and have not been read, such as "4-9". */
  unread?: string;
  why?: PdfTrouble;
}

/** An attached folder. It stands for the files directly inside it. */
export interface AIReferenceFolder {
  id: string;
  name: string;
  /** The files directly inside it, and how many of them go with a request. */
  total: number;
  used: number;
}

export interface AIReferences {
  files: AIReferenceInfo[];
  folders: AIReferenceFolder[];
  /** Attached things that were deleted or are no longer shared with this person. */
  gone: string[];
  /** The files' own words, when they were asked for. */
  texts?: { id: string; name: string; text: string }[];
}

export const NOTHING_ATTACHED: AIReferences = { files: [], folders: [], gone: [] };

/**
 * What stays attached without this file. When it came with a folder, the folder's other files take the folder's
 * place, so one file can be left out without losing the rest.
 */
export function withoutFile(attached: string[], refs: AIReferences, fileId: string): string[] {
  const folder = refs.files.find((f) => f.id === fileId)?.folderId;
  const next = attached.flatMap((id) => (id === fileId ? [] : id === folder ? refs.files.filter((f) => f.folderId === folder && f.id !== fileId).map((f) => f.id) : [id]));
  return [...new Set(next)].slice(0, MAX_ATTACHED);
}

/** The list as it looks at once, before the server has answered for what is still attached. */
export function shownWithout(refs: AIReferences, gone: { file: string } | { folder: string }, attached: string[]): AIReferences {
  const files = "file" in gone ? refs.files.filter((f) => f.id !== gone.file) : refs.files.filter((f) => f.folderId !== gone.folder || attached.includes(f.id));
  const folders = refs.folders.filter((f) => attached.includes(f.id));
  return { ...refs, files: files.map((f) => (f.folderId && !attached.includes(f.folderId) ? { ...f, folderId: undefined } : f)), folders };
}
