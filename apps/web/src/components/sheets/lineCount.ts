import { countLinesWith } from "@gleamsuite/core/sheets";

/*
 * Counts the lines of wrapped text by laying it out in this page, so rows are as high as the text really needs.
 * Importing this is enough.
 */

let probe: HTMLDivElement | null = null;
let ink: CanvasRenderingContext2D | null = null;
/** Lines already counted, by font, width and text. */
const counted = new Map<string, number>();

/** Forgets what was measured, for when a font has arrived that was not there yet. */
export const forgetMeasures = () => counted.clear();

if (typeof document !== "undefined") {
  countLinesWith(({ text, room, size, font, bold, italic }) => {
    const key = `${font}|${size}|${bold ? "b" : ""}${italic ? "i" : ""}|${room}|${text}`;
    const known = counted.get(key);
    if (known !== undefined) return known;
    let lines = text.split("\n").length;
    ink ??= document.createElement("canvas").getContext("2d");
    if (ink) ink.font = `${italic ? "italic " : ""}${bold ? 600 : 400} ${size}px ${font || getComputedStyle(document.body).fontFamily}`;
    // Most text fits on one line, which is quick to see. The rest is laid out by the browser, so it breaks as it will in the cell.
    if (!ink || lines > 1 || ink.measureText(text).width > room * 0.97) {
      if (!probe?.isConnected) {
        probe = document.createElement("div");
        probe.setAttribute("aria-hidden", "true");
        probe.style.cssText = "position:absolute;left:-10000px;top:0;visibility:hidden;contain:layout style;white-space:pre-wrap;overflow-wrap:anywhere;line-height:20px";
        document.body.appendChild(probe);
      }
      const s = probe.style;
      s.width = `${room}px`;
      s.fontFamily = font;
      s.fontSize = `${size}px`;
      s.fontWeight = bold ? "600" : "400";
      s.fontStyle = italic ? "italic" : "normal";
      probe.textContent = text;
      lines = Math.max(1, Math.round(probe.offsetHeight / 20));
    }
    if (counted.size > 20_000) counted.clear();
    counted.set(key, lines);
    return lines;
  });
}
