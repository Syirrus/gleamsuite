import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { parseFile, type ILyricsTag } from "music-metadata";

/* The words that came with the music: in the file itself, or in a file with the same name that ends in .lrc. */

const MOST = 400_000;

const stamp = (ms: number, [a, b]: string) => {
  const s = Math.max(0, ms) / 1000;
  return `${a}${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(3).padStart(6, "0")}${b}`;
};
const ONE_LINE = /[\r\n]+/g;
/** Tags hold them in many ways. All leave here as text, with the times as an .lrc file has them. */
export function lrcOf(tag: Pick<ILyricsTag, "text" | "syncText"> & { timeStampFormat?: number }): string {
  const parts = (tag.syncText ?? []).filter((p) => p.text && Number.isFinite(p.timestamp)) as { text: string; timestamp: number }[];
  // 2: in thousandths of a second. The other way counts the pieces of the file, which no player goes by.
  if (!parts.length || tag.timeStampFormat !== 2) return tag.text ?? "";
  // Some hold a word or a syllable at a time, and a break where a line ends.
  if (!parts.some((p) => /[\r\n]/.test(p.text))) return parts.map((p) => stamp(p.timestamp, "[]") + p.text).join("\n");
  const lines: string[] = [];
  let begins = true;
  for (const p of parts) {
    if (/^[\r\n]/.test(p.text)) begins = true;
    const said = p.text.replace(ONE_LINE, " ");
    if (begins) lines.push(stamp(p.timestamp, "[]"));
    lines.push(lines.pop()! + stamp(p.timestamp, "<>") + said);
    begins = /[\r\n]$/.test(p.text);
  }
  return lines.join("\n");
}
/** Those with times first. */
export async function wordsIn(file: string): Promise<string[]> {
  const { common } = await parseFile(file, { skipCovers: true });
  const all = (common.lyrics ?? []).map((l) => lrcOf(l as Parameters<typeof lrcOf>[0]).slice(0, MOST)).filter((t) => t.trim());
  const timed = (t: string) => (/\[\d+:\d/.test(t) ? 0 : 1);
  return all.sort((a, b) => timed(a) - timed(b)).slice(0, 4);
}

/** `file` is a song that may be read. What lies beside it is only taken when it is a plain file. */
export async function wordsBeside(file: string): Promise<string | null> {
  const base = file.replace(/\.[^./]+$/, "");
  for (const name of [`${base}.lrc`, `${base}.LRC`]) {
    const handle = await open(name, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW).catch(() => null);
    if (!handle) continue;
    try {
      const { size } = await handle.stat().then((s) => (s.isFile() ? s : { size: 0 }));
      if (!size || size > MOST * 2) continue;
      const bytes = Buffer.alloc(size);
      await handle.read(bytes, 0, size, 0);
      const wide = bytes[0] === 0xff && bytes[1] === 0xfe;
      if (wide) return bytes.toString("utf16le");
      // Old ones are not in UTF-8. Then it is most likely the alphabet of Western Europe.
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return new TextDecoder("windows-1252").decode(bytes);
      }
    } finally {
      await handle.close();
    }
  }
  return null;
}
