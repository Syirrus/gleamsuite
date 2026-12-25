import * as Y from "yjs";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { absolutePositionToRelativePosition, initProseMirrorDoc, relativePositionToAbsolutePosition, updateYFragment } from "@tiptap/y-tiptap";
import { DOC_FRAGMENT } from "../index";
import type { FilePlace } from "../agent";
import { docSchema } from "./schema";

/*
 * A document without an editor: its text to read and change, as the assistant's tools need it. Changes go into the
 * shared document the way the editor writes them, so what others do to the same paragraph stays.
 */

type Mapping = Parameters<typeof absolutePositionToRelativePosition>[2];
const pack = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unpack = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** What is marked in a document that is open, in a way that still holds when others add text before it. */
export function placeIn(doc: Y.Doc, mapping: Mapping, { from, to }: { from: number; to: number }): FilePlace {
  const text = doc.getXmlFragment(DOC_FRAGMENT);
  return { selection: [from, to].map((pos) => pack(Y.encodeRelativePosition(absolutePositionToRelativePosition(pos, text, mapping)))) };
}

export class DocCopy {
  state: EditorState;
  private readonly text: Y.XmlFragment;
  private readonly meta: ReturnType<typeof initProseMirrorDoc>["meta"];

  constructor(private readonly doc: Y.Doc, here?: FilePlace) {
    const schema = docSchema();
    this.text = doc.getXmlFragment(DOC_FRAGMENT);
    const made = initProseMirrorDoc(this.text, schema);
    this.meta = made.meta;
    // An empty document has one empty line, as in the editor.
    const text = made.doc.childCount ? made.doc : schema.topNodeType.createAndFill()!;
    this.state = EditorState.create({ doc: text });
    this.mark(here, made.mapping);
  }

  private mark(here: FilePlace | undefined, mapping: Mapping): void {
    const at = (here?.selection ?? []).slice(0, 2).map((packed) => {
      try {
        return relativePositionToAbsolutePosition(this.doc, this.text, Y.decodeRelativePosition(unpack(packed)), mapping);
      } catch {
        return null;
      }
    });
    const { doc } = this.state;
    const [from, to] = [at[0] ?? null, at[1] ?? null];
    // Without a place, the end is where one goes on writing.
    if (from === null || to === null || Math.max(from, to) > doc.content.size) return this.select(TextSelection.atEnd(doc));
    this.select(TextSelection.between(doc.resolve(from), doc.resolve(to)));
  }
  private select(selection: ReturnType<typeof TextSelection.between>): void {
    this.state = this.state.apply(this.state.tr.setSelection(selection));
  }

  dispatch(tr: Transaction): void {
    this.state = this.state.apply(tr);
    // One step at a time: of several at once, it can only be guessed which paragraph became which, and what others
    // wrote in one of them meanwhile would end up in another.
    this.doc.transact(() => {
      for (let i = 1; i <= tr.steps.length; i++) updateYFragment(this.doc, this.text, tr.docs[i] ?? tr.doc, this.meta);
    });
  }
}
