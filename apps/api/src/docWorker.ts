import { parentPort, workerData } from "node:worker_threads";
import { DOMParser, parseHTML } from "linkedom";
import { docStateFrom } from "@gleamsuite/core/doc-state";

/*
 * Makes one new document out of Markdown, in a thread of its own: what a model writes may be so long or so deeply
 * nested that this takes minutes, and the server has others to answer meanwhile. See docState.ts.
 */

/** Browsers say there is no such attribute; this reader says it is empty, which would count as a value. */
const { Element } = parseHTML("<p></p>") as unknown as { Element: { prototype: { getAttribute(name: string): string | null; hasAttribute(name: string): boolean } } };
const read = Element.prototype.getAttribute;
Element.prototype.getAttribute = function (name) {
  return this.hasAttribute(name) ? read.call(this, name) : null;
};

parentPort!.postMessage(docStateFrom(workerData as string, (html) => new DOMParser().parseFromString(html, "text/html")));
