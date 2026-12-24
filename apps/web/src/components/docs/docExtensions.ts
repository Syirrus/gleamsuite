import StarterKit from "@tiptap/starter-kit";
import { Collaboration } from "@tiptap/extension-collaboration";
import { CollaborationCaret } from "@tiptap/extension-collaboration-caret";
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import { Subscript } from "@tiptap/extension-subscript";
import { Superscript } from "@tiptap/extension-superscript";
import { TextAlign } from "@tiptap/extension-text-align";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { Highlight } from "@tiptap/extension-highlight";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Youtube } from "@tiptap/extension-youtube";
import { Placeholder, Selection } from "@tiptap/extensions";
import type { Extensions } from "@tiptap/react";
import { DOC_FRAGMENT } from "@gleamsuite/core";
import type { Collab } from "@/lib/collab";
import { CommentMark, createSuggestions, type SuggestionMode, DocImage, LineSpacing, PageBreak, TableOfContents, Indent, cellColorAttribute } from "./extensions";
import { SmoothCaret } from "../editor/smoothCaret";
import { LetterFade } from "../editor/letterFade";
import { SpokenText } from "../editor/spokenText";
import { insertMatching } from "./agent";
import { Find } from "./find";
import { markdownToHtml, unwrapSingleParagraph } from "@gleamsuite/core";
import { FocusMode } from "./focusMode";
import { PageGaps } from "./pageGaps";

const VIDEO_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
const isVideoHost = (src: unknown): boolean => {
  try {
    const url = new URL(String(src));
    return url.protocol === "https:" && VIDEO_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
};
/** Table cells that keep a background colour. */
const ColoredCell = TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...cellColorAttribute }; } });
const ColoredHeader = TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...cellColorAttribute }; } });

/** The video embed, for YouTube's own hosts only. The stock check lets look-alike hosts through, and a document can arrive from anyone. */
const SafeYoutube = Youtube.extend({
  renderHTML(props) {
    if (!isVideoHost(props.node.attrs.src)) return ["div", { "data-blocked-embed": "" }, "This embed was removed because it does not come from YouTube."];
    return this.parent!(props);
  },
});

/**
 * Everything a document is made of, for the editor on screen and for the copy a background task works in.
 * `caret: false` leaves out the cursors, which a copy nobody looks at has no use for.
 */
export function docExtensions(collab: Collab, opts: { mode: { current: SuggestionMode }; caret?: boolean }): Extensions {
  return [
    StarterKit.configure({
      // History comes from the shared Yjs document so undo only reverts the user's own changes.
      undoRedo: false,
      link: { openOnClick: collab.readOnly, autolink: true, defaultProtocol: "https" },
    }),
    TextStyle,
    Color,
    FontFamily,
    FontSize,
    Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ["heading", "paragraph"] }),
    LineSpacing,
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: true }, tableCell: false, tableHeader: false }),
    ColoredCell,
    ColoredHeader,
    Superscript,
    Subscript,
    Indent,
    DocImage.configure({ allowBase64: false }),
    PageBreak,
    PageGaps,
    TableOfContents,
    Find,
    SafeYoutube.configure({ nocookie: true, width: 640, height: 360 }),
    Placeholder.configure({ placeholder: collab.readOnly ? "" : "Start typing" }),
    Selection,
    CommentMark,
    createSuggestions(opts.mode),
    Collaboration.configure({ document: collab.doc, field: DOC_FRAGMENT }),
    // The whole user object is published: the header's presence list relies on its id.
    ...(opts.caret === false ? [] : [CollaborationCaret.configure({ provider: collab.provider, user: collab.user }), SmoothCaret, LetterFade, FocusMode, SpokenText.configure({ write: (editor, tr, from, to, text) => insertMatching(editor, tr, from, to, unwrapSingleParagraph(markdownToHtml(text))) })]),
  ];
}
