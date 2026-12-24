import type { AIStreamEvent } from "./ai-tasks";

/*
 * What goes wrong with small models, seen by the app itself: a model that repeats itself does not notice, one that
 * writes its commands as text thinks it carried them out, and one that says "Done" may have done nothing.
 */

/** How much has to be the same, over and over, before it is no list or table any more. */
const LOOP_CHARS = 1_500;
const LOOP_TIMES = 10;
const LONGEST_PIECE = 400;

/** Where a text begins to say the same thing over and over until its end, after the first time it says it. Null when it does not. */
export function loopStart(text: string): number | null {
  if (text.length < LOOP_CHARS) return null;
  for (let p = 1; p <= LONGEST_PIECE; p++) {
    let i = text.length - 1;
    while (i >= p && text[i] === text[i - p]) i--;
    const same = text.length - 1 - i;
    // Rules, empty cells and rows of zeros repeat for good reason, so what repeats has to be words.
    if (same < Math.max(LOOP_CHARS, p * LOOP_TIMES)) continue;
    if ((text.slice(-p).match(/\p{L}/gu) ?? []).length < 4) return null;
    // The full stop before the first repetition may look like the one that ends each of them.
    const end = text.slice(i + 1, i + 1 + p).search(/[.!?…。]/u);
    return end < 0 ? i + 1 : i + 2 + end;
  }
  return null;
}

/** Passes on what a model writes until it only repeats itself; then `stop` ends the request. */
export async function* untilLooping(stream: AsyncIterable<AIStreamEvent>, stop: () => void): AsyncGenerator<AIStreamEvent> {
  const written = { delta: "", thinking: "" };
  const looked = { delta: 0, thinking: 0 };
  for await (const event of stream) {
    yield event;
    if (event.type !== "delta" && event.type !== "thinking") continue;
    const text = (written[event.type] += event.text);
    if (text.length - looked[event.type] < 300) continue;
    looked[event.type] = text.length;
    const at = loopStart(text);
    if (at === null) continue;
    stop();
    yield { type: "looping", keep: event.type === "delta" ? at : written.delta.length };
    return;
  }
}

/** Marks of a tool call that was written as text: only a program should ever see these. */
const RAW_CALL = /<\|(?:im_start|im_end|tool_call|python_tag|channel|start_header_id)[^>]*\|?>|<\/?tool_calls?>|<function=\w|\[TOOL_CALLS\]|^\s*(?:```(?:json)?\s*)?\{\s*"(?:name|function|tool)"\s*:\s*"\w+"\s*,\s*"(?:arguments|parameters|args)"\s*:/im;
export const wroteCall = (text: string): boolean => RAW_CALL.test(text);

const THING = "(?:files?|documents?|docs?|folders?|spreadsheets?|sheets?|presentations?|decks?|slides?|reports?|drive)";
const DID = "(?:added|created|deleted|removed|saved|changed|updated|moved|renamed|inserted|replaced|made|written|wrote|put|copied|shared|sent)";
const ACTED = new RegExp(
  [
    "^\\W*(?:all )?(?:done|finished|erledigt|fertig|hecho|listo|c['’]est fait|voilà)\\s*(?:[.!,:–—-]|$)",
    `\\bI(?:['’]ve| have)? (?:(?:now|also|just|successfully|already) )*${DID}\\b[^.!?\\n]{0,90}\\b${THING}\\b`,
    `\\b${THING}\\b[^.!?\\n]{0,40}\\b(?:has|have|was|were) (?:(?:now|been|successfully) )*${DID}\\b(?! (?:by|in \\d))`,
    "\\bich habe [^.!?\\n]{0,90}\\b(?:hinzugefügt|erstellt|gelöscht|gespeichert|geändert|verschoben|umbenannt|eingefügt|angelegt)\\b",
    "\\bj['’]ai (?:bien )?(?:ajouté|créé|supprimé|enregistré|modifié|déplacé|renommé|inséré)(?!\\p{L})",
    "\\bhe (?:añadido|creado|eliminado|borrado|guardado|cambiado|movido|insertado)\\b",
  ].join("|"),
  "iu",
);
/** An answer that says it did something to a file. Whether it did, only the app knows. */
export const saysItActed = (text: string): boolean => ACTED.test(text);

/** What an AI service says about an error, without the code around it. */
export function serviceDetail(raw: string): string {
  try {
    const json = JSON.parse(raw) as { error?: { message?: unknown } | string; message?: unknown };
    const said = typeof json.error === "string" ? json.error : (json.error?.message ?? json.message);
    if (typeof said === "string") return said.slice(0, 300);
  } catch {
    /* plain text */
  }
  return raw.slice(0, 300);
}
