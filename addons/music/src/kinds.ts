/* The kinds of files that phones and browsers can play as they are, and what they are called on the way. */

export const KINDS: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  wav: "audio/wav",
  aif: "audio/aiff",
  aiff: "audio/aiff",
};
/** Music too, but no browser plays it. It is counted, so that nobody wonders where it is. */
const OTHERS = new Set(["wma", "ape", "wv", "mpc", "dsf", "dff", "tta", "tak", "m4p", "ra", "aax"]);

export const kindOf = (name: string): string => /\.([a-z0-9]{2,4})$/i.exec(name)?.[1]?.toLowerCase() ?? "";
export const plays = (kind: string): boolean => Object.hasOwn(KINDS, kind);
export const cannotPlay = (kind: string): boolean => OTHERS.has(kind);
export const isPicture = (kind: string): boolean => kind === "jpg" || kind === "jpeg" || kind === "png" || kind === "webp";
