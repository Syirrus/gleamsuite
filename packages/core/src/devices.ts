/*
 * What a person's devices are called, and what a notification says on them.
 */

/** What a browser says it is, in the words a person uses for their devices. */
export function deviceOf(agent: string): { name: string; browser: string } {
  const has = (what: RegExp) => what.test(agent);
  const name = has(/iPhone|iPod/) ? "iPhone"
    : has(/iPad/) ? "iPad"
    : has(/Android/) ? (has(/Mobile/) ? "Android phone" : "Android tablet")
    : has(/CrOS/) ? "Chromebook"
    : has(/Macintosh|Mac OS X/) ? "Mac"
    : has(/Windows/) ? "Windows computer"
    : has(/Linux|X11/) ? "Linux computer"
    : "Unknown device";
  // Most browsers also name the ones they are like, so the order matters.
  const browser = has(/Edg(e|A|iOS)?\//) ? "Edge"
    : has(/SamsungBrowser/) ? "Samsung Internet"
    : has(/OPR\/|OPiOS/) ? "Opera"
    : has(/Firefox|FxiOS/) ? "Firefox"
    : has(/Chrome|CriOS|Chromium/) ? "Chrome"
    : has(/Safari|AppleWebKit/) ? "Safari"
    : "";
  return { name, browser };
}

/** An iPhone with a home button has a screen of one of these heights, and a finger where others have a face. */
const HOME_BUTTON = [568, 667, 736];

/** What someone's device calls its way of knowing them. `height` is that of the screen, held upright. */
export function unlockWay(agent: string, touches: number, height: number): { name: string; by: "face" | "finger" } {
  const { name } = deviceOf(agent);
  if (name === "iPhone") return HOME_BUTTON.includes(height) ? { name: "Touch ID", by: "finger" } : { name: "Face ID", by: "face" };
  // An iPad says that it is a Mac.
  if (name === "iPad" || (name === "Mac" && touches > 1)) return { name: "Face ID or Touch ID", by: "face" };
  if (name === "Mac") return { name: "Touch ID", by: "finger" };
  if (name.startsWith("Android")) return { name: "your fingerprint or face", by: "finger" };
  if (name.startsWith("Windows")) return { name: "Windows Hello", by: "face" };
  return { name: "a passkey", by: "finger" };
}

/** A device that is signed in. */
export interface Device {
  id: string;
  /** "iPhone". */
  name: string;
  /** "Safari", or empty when it is the app from the home screen. */
  browser: string;
  app: boolean;
  /** The one that asks. */
  current: boolean;
  /** The app on this device was added from here, and has a sign-in of its own since. */
  source?: boolean;
  createdAt: string;
  seenAt: string;
  /** Seconds away after which it locks; null when it does not. */
  lock: number | null;
  /** Whether it gets notifications, and whether those say what they are about. */
  push: { detail: boolean } | null;
}

/** A passkey, as its owner sees it. */
export interface Passkey {
  id: string;
  /** Where it was made, unless they gave it another name. */
  name: string;
  /** Goes along to their other devices, through iCloud Keychain for example. */
  synced: boolean;
  createdAt: string;
  usedAt: string | null;
}

/** What a notification can be about. */
export type NewsKind = "done" | "review" | "asking" | "failed";

/** What stands on the lock screen as long as nobody chose otherwise. It says nothing about the person or their files. */
export const PLAIN_NEWS: Record<NewsKind | "test", string> = {
  done: "Your answer is ready",
  review: "Something needs your OK",
  asking: "The assistant has a question",
  failed: "A task could not finish",
  test: "Notifications work on this device",
};

/** The words a text starts with, without its markdown, ending at a whole word. */
export function openingWords(markdown: string, most = 160): string {
  const plain = markdown
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*$/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\d+\]/g, "")
    // A heading leads into what follows it.
    .replace(/^\s*#{1,6}\s+(.*?)[\s:.#]*$/gm, "$1:")
    .replace(/^\s*(>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`~|]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/ ([.,;:!?])/g, "$1")
    .trim()
    .replace(/:$/, "");
  if (plain.length <= most) return plain;
  const cut = plain.slice(0, most + 1);
  const end = cut.lastIndexOf(" ");
  return `${cut.slice(0, end > most / 2 ? end : most).replace(/[.,;:!?\s]+$/, "")}…`;
}

/** What there is to say of a request, for those who want to read it on the lock screen. */
export interface NewsAbout {
  /** The chat's title. */
  title: string;
  answer?: string;
  /** What the proposed changes would do, in the words of the assistant's list. */
  changes?: string[];
  question?: string;
}

/** What a notification says: plain, or with what it is about for a device where the person chose that. */
export function newsWords(kind: NewsKind, about: NewsAbout | null): { title: string; body: string } {
  const plain = PLAIN_NEWS[kind];
  const title = about ? openingWords(about.title, 80) : "";
  if (!about || !title) return { title: plain, body: "" };
  if (kind === "review") {
    const [first, ...more] = about.changes ?? [];
    const what = openingWords(first ?? "", 120);
    return { title, body: what ? `Needs your OK: ${what}${more.length ? ` and ${more.length} more` : ""}` : plain };
  }
  if (kind === "asking") return { title, body: openingWords(about.question ?? "") || plain };
  if (kind === "failed") return { title, body: "This could not be finished" };
  return { title, body: openingWords(about.answer ?? "") || plain };
}
