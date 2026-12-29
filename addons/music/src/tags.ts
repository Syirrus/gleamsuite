import { parseFile, type IAudioMetadata, type IPicture } from "music-metadata";
import { clean } from "./words.ts";

/* What a music file says about itself. */

export interface Tags {
  title: string;
  artist: string;
  album_artist: string;
  album: string;
  /** It says that it is on an album by many. */
  together: number;
  disc: number | null;
  track: number | null;
  year: number | null;
  genre: string;
  seconds: number;
  format: string;
  picture: number;
}

/** "03 - Low Tide.flac" is the third song and called "Low Tide". */
export function byName(path: string): Pick<Tags, "title" | "track"> {
  const name = path.split("/").at(-1)!.replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
  const numbered = /^(?:\d{1,2}[-.])?(\d{1,3})(?:\s*[-.)]\s*|\s+)(?=\D)(.+)$/.exec(name);
  return numbered ? { title: clean(numbered[2]), track: Number(numbered[1]) } : { title: clean(name) || "Song", track: null };
}
export const untagged = (path: string): Tags => ({ ...byName(path), artist: "", album_artist: "", album: "", together: 0, disc: null, year: null, genre: "", seconds: 0, format: "", picture: 0 });

const count = (n: unknown): number | null => (typeof n === "number" && Number.isInteger(n) && n > 0 && n < 10_000 ? n : null);
const NAMES: Record<string, string> = { mp3: "MP3", m4a: "AAC", aac: "AAC", flac: "FLAC", ogg: "Ogg", oga: "Ogg", opus: "Opus", wav: "WAV", aif: "AIFF", aiff: "AIFF" };
/** "FLAC 24-bit, 96 kHz" for what lost nothing, and "MP3, 320 kbit/s" for the rest. */
export function formatOf(kind: string, f: IAudioMetadata["format"]): string {
  const name = /alac/i.test(f.codec ?? "") ? "ALAC" : /opus/i.test(f.codec ?? "") ? "Opus" : (NAMES[kind] ?? kind.toUpperCase());
  const whole = f.lossless || ["ALAC", "FLAC", "WAV", "AIFF"].includes(name);
  const depth = whole && f.bitsPerSample ? ` ${f.bitsPerSample}-bit` : "";
  const more = whole ? (f.sampleRate ? `${Number((f.sampleRate / 1000).toFixed(1))} kHz` : "") : f.bitrate ? `${Math.round(f.bitrate / 1000)} kbit/s` : "";
  return `${name}${depth}${more ? `, ${more}` : ""}`;
}

const secondsOf = (f: IAudioMetadata["format"]): number => (Number.isFinite(f.duration) ? Math.max(0, Number(f.duration!.toFixed(2))) : 0);

export async function tagsOf(file: string, path: string, kind: string): Promise<Tags> {
  const { common: c, format } = await parseFile(file);
  const guess = byName(path);
  const year = count(c.originalYear) ?? count(c.year);
  return {
    title: clean(c.title) || guess.title,
    artist: clean(c.artist) || clean(c.artists?.join(", ")) || clean(c.albumArtist),
    album_artist: clean(c.albumArtist),
    album: clean(c.album),
    together: c.compilation ? 1 : 0,
    disc: count(c.discNumber),
    track: count(c.trackNumber) ?? (c.title ? null : guess.track),
    year: year && year > 1000 ? year : null,
    // Many files hold several in one: the first says the most.
    genre: clean(c.genres?.[0]?.split(/[;/,|]/)[0], 60),
    seconds: secondsOf(format),
    format: formatOf(kind, format),
    picture: c.picture?.length ? 1 : 0,
  };
}

/**
 * How long a song lasts, for files that do not say so at their start: the whole file is read and its pieces counted.
 * The rate of an MP3 that changes is only right after that as well.
 */
export async function lengthOf(file: string, kind: string): Promise<Pick<Tags, "seconds" | "format">> {
  const { format } = await parseFile(file, { duration: true, skipCovers: true });
  return { seconds: secondsOf(format), format: formatOf(kind, format) };
}

/** The picture in a file: the front cover, if it says which one that is. */
export async function pictureIn(file: string): Promise<IPicture | null> {
  const { common } = await parseFile(file);
  const all = common.picture ?? [];
  return all.find((p) => /front/i.test(p.type ?? "")) ?? all[0] ?? null;
}
