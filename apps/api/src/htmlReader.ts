import { DOMParser, parseHTML } from "linkedom";

/** Browsers say there is no such attribute; this reader says it is empty, which would count as a value. */
const { Element } = parseHTML("<p></p>") as unknown as { Element: { prototype: { getAttribute(name: string): string | null; hasAttribute(name: string): boolean } } };
const read = Element.prototype.getAttribute;
Element.prototype.getAttribute = function (name) {
  return this.hasAttribute(name) ? read.call(this, name) : null;
};

/** Reads HTML as a page would, for what is made of it here. */
export const readHtml = (html: string): { body: unknown } => new DOMParser().parseFromString(html, "text/html");
