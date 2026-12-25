import { DOMParser, parseHTML } from "linkedom";
import { docStateFrom } from "@gleamsuite/core/doc-state";

/** Browsers say there is no such attribute; this reader says it is empty, which would count as a value. */
const { Element } = parseHTML("<p></p>") as unknown as { Element: { prototype: { getAttribute(name: string): string | null; hasAttribute(name: string): boolean } } };
const read = Element.prototype.getAttribute;
Element.prototype.getAttribute = function (name) {
  return this.hasAttribute(name) ? read.call(this, name) : null;
};

/** The saved state of a new document holding the given Markdown, base64, made without a browser. */
export const docStateFromMarkdown = (markdown: string): string => docStateFrom(markdown, (html) => new DOMParser().parseFromString(html, "text/html"));
