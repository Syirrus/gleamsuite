"use client";
import * as React from "react";
import { EyeOff, Pencil, X } from "lucide-react";
import { Cover, HIDDEN_KINDS, KIND_NAME, MAX_HIDDEN_CHARS, MAX_PDF_MB, READABLE_PICTURE, cleanHidden, findInBlocks, guessKind, leftKey, withSpotted, type FileLook, type HiddenKind, type HiddenWord, type LookBlock, type PdfTrouble, type ScanProblem, type ScanProgress } from "@gleamsuite/core";
import { cn } from "@gleamsuite/ui";
import { coverNow, hideWords, lookAt, lookedAt, readsHere, showWord, useAnonymizer } from "@/lib/anonymizer";
import { ApiError, errorMessage } from "@/lib/api";
import { calm, Slide, type Part } from "@/lib/motion";
import { closed, type Ask as Asked } from "@/lib/review";
import { SCAN_POLL, aboutTime, readScans } from "@/lib/scans";
import "./review.css";

/*
 * A file as the AI service would get it, for its person to look through first. Likely names are asked about one by
 * one; everything else is marked with a finger or the mouse. What is hidden here is hidden in every file and message.
 *
 * A scan or a photo is read first, by a model on the person's own network. What they look through is the text of that.
 */

/** Too long to be kept on one line. */
const isLong = (s: string) => s.length > 26 || s.includes("\n");
const many = (n: number, what: string) => `${n.toLocaleString()} ${what}${n === 1 ? "" : "s"}`;

/** Something that may have to be hidden, wherever it stands in the file. */
interface Likely {
  key: string;
  text: string;
  kind: HiddenKind;
  /** Where it stands first. */
  block: number;
}
interface Mark {
  at: number;
  end: number;
  hit?: { word: HiddenWord; label: string };
  ask?: string;
}

/** One paragraph or cell: its text in pieces, of which some are hidden and some are asked about. */
const Piece = React.memo(function Piece({ text, as: As = "p", cover, asks, now, fresh, id }: { text: string; as?: React.ElementType; cover: Cover | null; asks: Mark[]; now: string | null; fresh?: boolean; id: string }) {
  const marks: Mark[] = (cover?.hits(text) ?? []).map((h) => ({ at: h.at, end: h.end, hit: { word: h.word, label: h.label } }));
  const hits = [...marks];
  for (const a of asks) {
    // Of a name that is hidden in part, the rest is asked about.
    let at = a.at;
    const ask = (end: number) => text.slice(at, end).trim() && marks.push({ ...a, at: at + /^\s*/.exec(text.slice(at, end))![0].length, end: at + text.slice(at, end).trimEnd().length });
    for (const h of hits) {
      if (h.at >= a.end || h.end <= at) continue;
      ask(h.at);
      at = h.end;
    }
    ask(a.end);
  }
  marks.sort((a, b) => a.at - b.at);
  const out: React.ReactNode[] = [];
  let i = 0;
  const plain = (to: number) => {
    if (to > i) out.push(<span key={i} data-at={i}>{text.slice(i, to)}</span>);
    i = to;
  };
  for (const m of marks) {
    plain(m.at);
    const words = text.slice(m.at, m.end);
    if (m.hit)
      out.push(
        <span key={m.at} className="gs-hid" data-word={m.hit.word.id} data-long={isLong(words) || undefined}>
          <span data-at={m.at}>{words}</span>
          <b aria-hidden>{m.hit.label.slice(1, -1)}</b>
        </span>,
      );
    else out.push(<mark key={m.at} className="gs-likely" data-ask={m.ask} data-now={m.ask === now || undefined} data-long={isLong(words) || undefined} data-at={m.at}>{words}</mark>);
    i = m.end;
  }
  plain(text.length);
  return (
    <As data-piece={id} data-fresh={fresh || undefined}>
      {out}
    </As>
  );
});

const LEFT_OUT = "The AI is told that it did not see this file.";
/** What to say of a PDF that has no text to look through: a title, and what can be done about it. */
const NO_TEXT: Record<PdfTrouble, [string, string]> = {
  scan: ["This PDF is a scan", "Its pages are pictures."],
  large: ["This PDF is too large", `GleamSuite reads PDFs of up to ${MAX_PDF_MB} MB. ${LEFT_OUT} Save it in a smaller size or in parts to have it read.`],
  locked: ["This PDF has a password", `It cannot be opened without it. ${LEFT_OUT} Save a copy without the password to have it read.`],
  broken: ["This PDF cannot be opened", `It is damaged, or not really a PDF. ${LEFT_OUT}`],
  slow: ["This PDF took too long to open", `${LEFT_OUT} Try again in a moment, or save it in parts.`],
};
/** What the person can do where nothing on their own network can read a picture. */
const NO_READER = (admin: boolean) =>
  `Only an AI model on your own network may read it while the anonymizer is on, and none that can see pictures is set up. ${admin ? "You can add one in Settings › AI." : "Your admin can add one."} ${LEFT_OUT}`;
const PICTURE_KIND = `Photos can be read as JPEG, PNG, WebP or GIF, but not in this format. ${LEFT_OUT}`;
/** Why the reading of a scan or photo stopped, and whether it is worth another try. */
const STUCK: Partial<Record<ScanProblem, [string, string]>> = {
  away: ["The AI model did not answer", "It runs on your own network. Check that it is switched on, then try again."],
  unclear: ["The photo could not be made out", "The AI model on your network found nothing it could put into words. A sharper photo may help."],
  unopened: ["This photo could not be opened", "It is damaged, or far too large."],
};
const OTHER: [string, string] = [
  "This cannot be looked through yet",
  `The anonymizer can hide things in documents, spreadsheets, presentations, text files and PDFs with text, but not in this kind of file. ${LEFT_OUT} To send it as it is, switch the anonymizer off.`,
];

const AS: Record<LookBlock["as"], React.ElementType> = { title: "h2", h1: "h3", h2: "h4", h3: "h5", p: "p", li: "p", row: "div", part: "h3", note: "p" };
const NONE: Mark[] = [];
const keyAt = (block: number, cell?: number) => (cell === undefined ? `${block}` : `${block}:${cell}`);

const Block = React.memo(function Block({ block: b, i, cover, asks, now }: { block: LookBlock; i: number; cover: Cover | null; asks: Map<string, Mark[]>; now: string | null }) {
  if (b.cells)
    return (
      <div className="gs-look-row" data-fresh={b.fresh || undefined}>
        {b.cells.map((c, n) => c && <Piece key={n} as="span" id={keyAt(i, n)} text={c} cover={cover} asks={asks.get(keyAt(i, n)) ?? NONE} now={now} />)}
      </div>
    );
  return (
    <div className="gs-look-block" data-as={b.as}>
      <Piece as={AS[b.as]} id={keyAt(i)} text={b.text} cover={cover} asks={asks.get(keyAt(i)) ?? NONE} now={now} fresh={b.fresh} />
    </div>
  );
});

const NO_SPACES = /[\u0e00-\u0eff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
/** The words of a piece, without the marks around them: what can be tapped. */
function wordsIn(text: string): { at: number; end: number }[] {
  const out: { at: number; end: number }[] = [];
  const take = (at: number, s: string) => {
    const lead = /^[^\p{L}\p{N}#@+]*/u.exec(s)![0].length;
    const tail = /[^\p{L}\p{N}%]*$/u.exec(s)![0].length;
    if (s.length - lead - tail > 0) out.push({ at: at + lead, end: at + s.length - tail });
  };
  for (const m of text.matchAll(/\S+/g)) {
    if (NO_SPACES.test(m[0]) && typeof Intl.Segmenter === "function") for (const s of new Intl.Segmenter(undefined, { granularity: "word" }).segment(m[0])) take(m.index + s.index, s.segment);
    else take(m.index, m[0]);
  }
  return out;
}

/** Lets words be marked: a tap or click on one, or a sideways swipe or a drag over several. Up and down still scrolls. */
function useMarker(paper: React.RefObject<HTMLDivElement | null>, on: { words: (text: string) => void; hidden: (id: string) => void; likely: (key: string) => void }) {
  const act = React.useRef(on);
  React.useLayoutEffect(() => {
    act.current = on;
  });
  React.useEffect(() => {
    const el = paper.current;
    if (!el) return;
    let drag: { id: number; piece: HTMLElement; text: string; words: { at: number; end: number; rects: DOMRect[] }[]; from: number; to: number; x: number; y: number; moved: boolean; hit: HTMLElement | null; layer: HTMLElement } | null = null;
    /** Where a stretch of the piece's text stands on the screen, against the piece's own corner. */
    const rectsOf = (piece: HTMLElement, at: number, end: number): DOMRect[] => {
      const o = piece.getBoundingClientRect();
      const out: DOMRect[] = [];
      for (const s of piece.querySelectorAll<HTMLElement>("[data-at]")) {
        const start = Number(s.dataset.at);
        const node = s.firstChild;
        const size = node?.textContent?.length ?? 0;
        if (!node || start >= end || start + size <= at) continue;
        const range = document.createRange();
        range.setStart(node, Math.max(0, at - start));
        range.setEnd(node, Math.min(size, end - start));
        for (const r of range.getClientRects()) out.push(new DOMRect(r.x - o.x, r.y - o.y, r.width, r.height));
      }
      return out;
    };
    const near = (x: number, y: number): number => {
      const o = drag!.piece.getBoundingClientRect();
      let best = -1;
      let least = Infinity;
      drag!.words.forEach((w, i) => {
        for (const r of w.rects) {
          const dx = Math.max(r.left + o.x - x, 0, x - r.right - o.x);
          // The line counts for more than the place on it.
          const dy = Math.max(r.top + o.y - y, 0, y - r.bottom - o.y) * 4;
          if (dx + dy < least) [best, least] = [i, dx + dy];
        }
      });
      return best;
    };
    const paint = () => {
      const { words, from, to, layer, piece } = drag!;
      const [a, b] = [Math.min(from, to), Math.max(from, to)];
      layer.replaceChildren(
        ...rectsOf(piece, words[a]!.at, words[b]!.end).map((r) => {
          const i = document.createElement("i");
          i.style.cssText = `transform:translate(${r.x}px,${r.y}px);width:${r.width}px;height:${r.height}px`;
          return i;
        }),
      );
    };
    const end = () => {
      drag?.layer.remove();
      drag = null;
    };
    const down = (e: PointerEvent) => {
      end();
      const target = e.target as HTMLElement;
      const piece = target.closest<HTMLElement>("[data-piece]");
      if (e.button || !piece || !e.isPrimary) return;
      const text = [...piece.querySelectorAll<HTMLElement>("[data-at]")].map((s) => s.textContent).join("");
      const words = wordsIn(text).map((w) => ({ ...w, rects: rectsOf(piece, w.at, w.end) }));
      if (!words.length) return;
      const layer = document.createElement("span");
      layer.className = "gs-look-marking";
      drag = { id: e.pointerId, piece, text, words, from: 0, to: 0, x: e.clientX, y: e.clientY, moved: false, hit: target.closest<HTMLElement>("[data-word], [data-ask]"), layer };
      drag.from = drag.to = near(e.clientX, e.clientY);
      piece.append(layer);
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved) {
        if (Math.abs(e.clientX - drag.x) < 6 && (e.pointerType === "touch" || Math.abs(e.clientY - drag.y) < 6)) return;
        drag.moved = true;
        el.setPointerCapture(e.pointerId);
      }
      const to = near(e.clientX, e.clientY);
      if (to !== drag.to || !drag.layer.firstChild) {
        drag.to = to;
        paint();
      }
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { hit, moved, words, from, to, text, piece } = drag;
      end();
      if (!moved && hit) return hit.dataset.word ? act.current.hidden(hit.dataset.word) : act.current.likely(hit.dataset.ask!);
      if (!moved) {
        // Beside the words, a tap means nothing.
        const o = piece.getBoundingClientRect();
        if (!words[from]!.rects.some((r) => e.clientX >= r.left + o.x - 6 && e.clientX <= r.right + o.x + 6 && e.clientY >= r.top + o.y - 6 && e.clientY <= r.bottom + o.y + 6)) return;
      }
      act.current.words(text.slice(words[Math.min(from, to)]!.at, words[Math.max(from, to)]!.end));
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", end);
    return () => {
      end();
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", end);
    };
  }, [paper]);
}

/** How many blocks are drawn at first, and with each stretch that is scrolled to. */
const SOME = 160;

/** The photo itself, above the words for it: small at first, and as wide as there is room once it is tapped. */
function Photo({ id, name }: { id: string; name: string }) {
  const [large, setLarge] = React.useState(false);
  return (
    <button type="button" className="gs-look-photo" aria-label={large ? "Show the photo smaller" : "Show the photo larger"} aria-expanded={large} onClick={() => setLarge(!large)}>
      <img src={`/api/files/${id}/download?inline=1`} alt={name} decoding="async" draggable={false} />
    </button>
  );
}

const LOOKS: Partial<Record<HiddenKind, string>> = {
  person: "a name", company: "a company", host: "the address of a computer", address: "an address", phone: "a phone number", email: "an email address", date: "a date of birth", amount: "an amount", account: "an account number", detail: "something private",
};
const looksLike = (k: HiddenKind) => (k === "code" ? "This number could be looked up" : `Looks like ${LOOKS[k] ?? `a ${KIND_NAME[k].toLowerCase()}`}`);

/** What it is that was hidden: the AI gets it as [Amount 1] or [Place 2]. In one line on a phone, with the chosen one in view. */
function Kinds({ word, disabled, onPick }: { word: HiddenWord; disabled: boolean; onPick: (kind: HiddenKind) => void }) {
  const line = React.useRef<HTMLDivElement>(null);
  const first = React.useRef(true);
  React.useLayoutEffect(() => {
    const el = line.current!;
    const on = el.querySelector<HTMLElement>("[aria-checked=true]");
    if (on) el.scrollTo({ left: on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2, behavior: first.current || calm() ? "instant" : "smooth" });
    first.current = false;
  }, [word.id, word.kind]);
  return (
    <div ref={line} className="gs-look-kinds" role="radiogroup" aria-label={`What “${word.text}” is`}>
      {HIDDEN_KINDS.map((k) => (
        <button key={k} type="button" role="radio" aria-checked={word.kind === k} disabled={disabled && word.kind !== k} onClick={() => word.kind !== k && onPick(k)}>
          {KIND_NAME[k]}
        </button>
      ))}
    </div>
  );
}

const soFarName = (pages: number) => (pages === 1 ? "Go on with the page so far" : `Go on with the ${pages} pages so far`);

/** While the pages of a scan or a photo are read. It goes on when this is closed. */
function Reading({ look, scan, onSoFar }: { look: FileLook; scan: ScanProgress; onSoFar: () => void }) {
  const waits = scan.state === "waiting" && !scan.done;
  return (
    <div className="gs-look-body" aria-busy>
      <div className="gs-look-paper gs-look-scan" data-photo={look.photo || undefined}>
        {look.photo ? <img src={`/api/files/${look.id}/download?inline=1`} alt={look.name} decoding="async" /> : [62, 94, 88, 97, 40, 91, 85, 58].map((w, i) => <i key={i} className="gs-look-line" style={{ width: `${w}%` }} />)}
        <span className="gs-look-beam" aria-hidden />
      </div>
      <div className="gs-look-far">
        <b role="status">{waits ? "It is next in line" : look.photo ? "Reading the photo" : `Reading page ${Math.min(scan.done + 1, scan.total)} of ${scan.total}`}</b>
        {scan.total > 1 && (
          <span className="gs-look-bar" aria-hidden>
            <i style={{ transform: `scaleX(${scan.done / scan.total})` }} />
          </span>
        )}
        <p>
          {scan.total > 1 && scan.left !== undefined && <>{aboutTime(scan.left).replace(/^./, (c) => c.toUpperCase())}. </>}
          An AI model on your own network does this, so the {look.photo ? "photo" : "pages"} never {look.photo ? "leaves" : "leave"} it. You can close this, it goes on.
        </p>
        {scan.done > 0 && (
          <button type="button" className="gs-look-pill" onClick={onSoFar}>
            {soFarName(scan.done)}
          </button>
        )}
      </div>
    </div>
  );
}

function Paper({ look, onReady, onRest, last }: { look: FileLook; onReady: (kept: string[]) => Promise<void>; onRest: () => void; last: boolean }) {
  const words = useAnonymizer()?.words;
  const cover = coverNow();
  const body = React.useRef<HTMLDivElement>(null);
  const paper = React.useRef<HTMLDivElement>(null);
  const foot = React.useRef<HTMLDivElement>(null);
  const [left, setLeft] = React.useState<ReadonlySet<string>>(() => new Set(look.kept));
  /** What was hidden or tapped last: its kind can be changed, and it can be shown again. */
  const [open, setOpen] = React.useState<string | null>(null);
  const [ai, setAi] = React.useState(false);
  const [typing, setTyping] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [upTo, setUpTo] = React.useState(SOME);

  /* What was found once stays found; what is hidden or let stand falls out of it. A phone number and the like is hidden
     already, unless it was taken off the list some time: then it is asked about in every file that is new. */
  const found = React.useMemo(() => withSpotted(look.blocks, findInBlocks(look.blocks, look.own), look.spotted), [look]);
  const likely = React.useMemo(() => {
    const all = new Map<string, Likely>();
    for (const f of found) {
      const key = leftKey(f.text);
      if (!all.has(key) && !left.has(key) && (!cover?.hits(f.text).length || (f.kind === "person" && cover.halfHidden(f.text)))) all.set(key, { key, text: f.text, kind: f.kind, block: f.block });
    }
    return [...all.values()];
    // The cover is made of the words.
  }, [found, left, words]);
  const asks = React.useMemo(() => {
    const open = new Set(likely.map((l) => l.key));
    const all = new Map<string, Mark[]>();
    for (const f of found) {
      const key = leftKey(f.text);
      if (!open.has(key)) continue;
      const at = keyAt(f.block, f.cell);
      all.set(at, [...(all.get(at) ?? []), { at: f.at, end: f.end, ask: key }]);
    }
    return all;
  }, [found, likely]);
  const [picked, setPicked] = React.useState<string | null>(null);
  const now = open ? null : (likely.find((l) => l.key === picked) ?? likely[0] ?? null);
  const word = open ? (words?.find((w) => w.id === open) ?? null) : null;
  const places = React.useMemo(() => {
    if (!word) return 0;
    const one = new Cover([word]);
    return look.blocks.reduce((n, b) => n + (b.cells ?? [b.text]).reduce((m, t) => m + one.hits(t).length, 0), 0);
  }, [word, look]);
  const fresh = React.useMemo(() => look.blocks.findIndex((b) => b.fresh), [look]);

  const attempt = async (what: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await what();
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const hide = (items: { text: string; kind: HiddenKind }[], shows = false) =>
    attempt(async () => {
      for (let i = 0; i < items.length; i += 500) await hideWords(items.slice(i, i + 500));
      // Straight from the list as it is now, as this render still has the old one.
      if (shows) setOpen(coverNow()?.words.find((w) => w.text.toLowerCase() === cleanHidden(items[0]!.text).toLowerCase())?.id ?? null);
      else setOpen(null);
    });
  useMarker(paper, {
    words: (text) => {
      const clean = cleanHidden(text);
      if (clean.length < 2 || busy) return;
      if (clean.length > MAX_HIDDEN_CHARS) return setProblem("That is too much at once. Mark the names in it one by one.");
      setAi(false);
      void hide([{ text: clean, kind: guessKind(clean) }], true);
    },
    hidden: (id) => setOpen(open === id ? null : id),
    likely: (key) => {
      setOpen(null);
      setPicked(key);
    },
  });

  /* The one that is asked about is in view; what was changed since the last time is what is seen first. */
  const at = now?.block ?? -1;
  const key = now?.key;
  const drawn = React.useRef(false);
  React.useEffect(() => {
    const target = at >= 0 ? at : drawn.current ? -1 : fresh;
    if (target < 0) return;
    if (target >= upTo) return setUpTo(target + SOME);
    const el = at >= 0 ? body.current?.querySelector(`[data-now]`) : body.current?.querySelector("[data-fresh]");
    if (!el) return;
    const [a, b] = [el.getBoundingClientRect(), body.current!.getBoundingClientRect()];
    // One that can be read already does not move.
    if (a.top < b.top + 40 || a.bottom > b.bottom - 40) el.scrollIntoView({ block: "center", behavior: drawn.current && !calm() ? "smooth" : "instant" });
    drawn.current = true;
  }, [at, key, upTo, fresh]);
  const more = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = more.current;
    if (!el) return;
    const watch = new IntersectionObserver(([e]) => e!.isIntersecting && setUpTo((n) => n + SOME), { root: body.current, rootMargin: "1200px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, [upTo]);

  return (
    <>
      <div ref={body} className="gs-look-body" tabIndex={0} aria-label="The text of the file">
        {look.state === "changed" && fresh >= 0 && <p className="gs-look-tip">This file changed since you looked. What is new has a line beside it.</p>}
        {look.unread && (
          <p className="gs-look-tip">
            {/^\d+$/.test(look.unread) ? `Page ${look.unread} is a picture or empty. The AI does not see it.` : `Pages ${look.unread} are pictures or empty. The AI does not see them.`}
            {look.scan && look.scan.state !== "done" && (
              <>
                {" "}
                <button type="button" onClick={onRest}>
                  {/^\d+$/.test(look.unread) ? "Read it" : "Read them"}
                </button>
              </>
            )}
          </p>
        )}
        {look.photo && <Photo id={look.id} name={look.name} />}
        <div ref={paper} className="gs-look-paper" data-ai={ai || undefined}>
          {look.blocks.slice(0, upTo).map((b, i) => (
            <Block key={i} block={b} i={i} cover={cover} asks={asks} now={now?.key ?? null} />
          ))}
          {look.blocks.length === 1 && <p className="gs-look-empty">There is no other text in this file.</p>}
          {upTo < look.blocks.length && <div ref={more} />}
        </div>
      </div>
      <div ref={foot} className="gs-look-foot">
        {problem && (
          <p role="alert" className="gs-look-problem">
            {problem}
          </p>
        )}
        <div className="gs-look-say" aria-live="polite">
          {typing !== null ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const text = cleanHidden(typing);
                if (text.length > 1) void hide([{ text, kind: guessKind(text) }], true).then(() => setTyping(null));
              }}
            >
              <input value={typing} autoFocus maxLength={MAX_HIDDEN_CHARS} aria-label="Name or word to hide" placeholder="Name or word to hide" enterKeyHint="done" onChange={(e) => setTyping(e.target.value)} />
              <button type="button" className="gs-look-pill" onClick={() => setTyping(null)}>
                Cancel
              </button>
              <button type="submit" className="gs-look-pill" data-go disabled={busy || typing.trim().length < 2}>
                Hide
              </button>
            </form>
          ) : word ? (
            <>
              <span>
                <b>{word.text}</b>
                <small>{places ? `Hidden in ${many(places, "place")} here` : "Hidden everywhere"}. What is it?</small>
              </span>
              <button
                type="button" className="gs-look-pill" disabled={busy}
                onClick={() =>
                  void attempt(async () => {
                    await showWord(word.id);
                    setLeft((l) => new Set(l).add(leftKey(word.text)));
                    setOpen(null);
                  })
                }
              >
                Show it
              </button>
            </>
          ) : now ? (
            <>
              <span>
                <b>{now.text}</b>
                <small>
                  {looksLike(now.kind)}
                  {likely.length > 1 && `, ${(likely.length - 1).toLocaleString()} more after it`}
                </small>
              </span>
              <button type="button" className="gs-look-pill" disabled={busy} onClick={() => setLeft((l) => new Set(l).add(now.key))}>
                Leave
              </button>
              <button type="button" className="gs-look-pill" data-go disabled={busy} onClick={() => void hide([{ text: now.text, kind: now.kind }])}>
                Hide
              </button>
            </>
          ) : (
            <>
              <span>
                <b>Anything else?</b>
                <small>Tap or highlight it, then say what it is. Only you know what gives someone away.</small>
              </span>
              <button type="button" className="gs-look-round" aria-label="Type something to hide" title="Type something to hide" onClick={() => setTyping("")}>
                <Pencil size={19} strokeWidth={1.75} />
              </button>
            </>
          )}
        </div>
        {word && typing === null && <Kinds word={word} disabled={busy} onPick={(kind) => void hide([{ text: word.text, kind }], true)} />}
        <div className="gs-look-end">
          <div className="gs-look-seg" role="group" aria-label="What is shown" data-second={ai || undefined}>
            <button type="button" aria-pressed={!ai} onClick={() => setAi(false)}>
              Original
            </button>
            <button type="button" aria-pressed={ai} onClick={() => setAi(true)}>
              AI sees
            </button>
          </div>
          {likely.length > 1 && !open ? (
            <button type="button" className="gs-look-pill" disabled={busy} onClick={() => void hide(likely.map((l) => ({ text: l.text, kind: l.kind })))}>
              Hide all {likely.length.toLocaleString()}
            </button>
          ) : (
            <button type="button" className="gs-look-pill" data-go disabled={busy || likely.length > 0} onClick={() => void attempt(() => onReady([...left]))}>
              {last ? "Done" : "Next file"}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

export default function Review({ files, done }: Pick<Asked, "files" | "done">) {
  const [at, setAt] = React.useState(0);
  const [look, setLook] = React.useState<FileLook | { failed: string } | null>(null);
  const [again, setAgain] = React.useState(0);
  const ready = React.useRef<string[]>([]);
  const file = files[at]!;
  /** How far the reading of a scan or photo is, while it goes on or is stuck. */
  const [reading, setReading] = React.useState<ScanProgress | null>(null);
  /** The file whose pages that are pictures are wanted as well. */
  const [rest, setRest] = React.useState<string | null>(null);
  const wanted = !!file.rest || rest === file.id;
  /** More may come in while it is open. */
  const all = React.useRef(files);
  React.useLayoutEffect(() => {
    all.current = files;
  });
  /** Ends asking how far it is. */
  const enough = React.useRef(() => {});
  React.useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (enough.current = () => {
      gone = true;
      clearTimeout(timer);
    });
    const show = async (): Promise<FileLook | null> => {
      try {
        const l = await lookAt(file.id);
        if (l.state === "cannot") closed.add(l.id);
        if (gone) return null;
        setLook(l);
        return l;
      } catch (err) {
        if (!gone) setLook({ failed: errorMessage(err) });
        return null;
      }
    };
    const read = async (first: boolean) => {
      const scan = await readScans([file.id], { again: first }).then(([f]) => f?.scan ?? null, () => undefined);
      if (gone) return;
      if (scan === null || scan?.state === "done") {
        if (await show()) setReading(null);
        return;
      }
      // It has just been put in line, and is mostly next.
      if (scan) setReading(first && scan.state === "waiting" ? { ...scan, state: "reading" } : scan);
      if (!scan?.problem) timer = setTimeout(() => void read(false), SCAN_POLL);
    };
    void show().then((l) => {
      if (!l) return;
      const { scan } = l;
      if (scan && scan.state !== "done" && (wanted || (scan.whole && !scan.enough))) {
        setReading({ ...scan, problem: undefined, state: "reading" });
        void read(true);
      } else setReading(null);
      // The ones after it are read meanwhile.
      const next = all.current.slice(at + 1).map((f) => f.id);
      if (next.length && readsHere()) readScans(next, { whole: true }).catch(() => {});
    });
    return end;
  }, [file.id, again, wanted, at]);
  /** Not the rest of the pages: the ones that were read are looked through. */
  const soFar = async () => {
    enough.current();
    await readScans([file.id], { stop: true }).catch(() => {});
    const l = await lookAt(file.id).catch((err: unknown) => ({ failed: errorMessage(err) }));
    setLook(l);
    setReading(null);
  };

  /* It comes up from below on a phone and in from the side elsewhere. */
  const place = React.useRef<HTMLDialogElement>(null);
  const veil = React.useRef<HTMLDivElement>(null);
  const box = React.useRef<HTMLElement>(null);
  const [slide] = React.useState(() => new Slide(1));
  const parts = (): Part[] => {
    const side = window.matchMedia("(min-width: 701px)").matches;
    return [
      { el: box.current!, pose: (p) => ({ transform: side ? `translateX(${p * 104}%)` : `translateY(${p * 102}%)` }) },
      { el: veil.current!, pose: (p) => ({ opacity: String(1 - p) }) },
    ];
  };
  const act = React.useRef({ parts, done });
  React.useLayoutEffect(() => {
    act.current = { parts, done };
  });
  React.useLayoutEffect(() => {
    const el = place.current!;
    if (!el.open) el.showModal();
    // Not the way out: what the screen is about is read out first.
    el.querySelector<HTMLElement>("[data-about]")?.focus({ preventScroll: true });
    slide.go(act.current.parts(), 0, { from: 1, then: () => slide.rest(0) });
    return () => {
      slide.rest();
      el.close();
    };
  }, [slide]);
  const leaving = React.useRef(false);
  const close = () => {
    if (leaving.current) return;
    leaving.current = true;
    const el = place.current!;
    // Only a picture on its way out, as with the sheets of the app: the page below can be used at once.
    el.close();
    el.setAttribute("open", "");
    el.dataset.leaving = "";
    slide.go(parts(), 1, { then: () => act.current.done(ready.current) });
  };
  const next = () => {
    if (at + 1 >= files.length) return close();
    setLook(null);
    setReading(null);
    setAt(at + 1);
  };
  const finish = async (kept: string[]) => {
    const l = look as FileLook;
    try {
      await lookedAt(l.id, l.mark, kept);
    } catch (err) {
      // It was changed while it was looked at: the new text is shown, with what is new in it marked.
      if (err instanceof ApiError && err.status === 409) setAgain((n) => n + 1);
      throw err;
    }
    ready.current.push(l.id);
    closed.delete(l.id);
    next();
  };
  const { admin = false } = useAnonymizer() ?? {};
  const stuck = reading?.problem;
  const blocked = look && ("failed" in look || look.state === "cannot" || !!stuck);
  const [title, why] = ((): [string, string] => {
    if (!look) return ["", ""];
    if ("failed" in look) return ["This file could not be opened", look.failed];
    const said = stuck && STUCK[stuck];
    if (said) return said;
    if (look.photo) return [stuck || READABLE_PICTURE.test(look.name) ? "This photo stays here" : "This photo cannot be read", stuck || READABLE_PICTURE.test(look.name) ? NO_READER(admin) : PICTURE_KIND];
    if (stuck || look.why === "scan") return [NO_TEXT.scan[0], `${NO_TEXT.scan[1]} ${NO_READER(admin)}`];
    return look.why ? NO_TEXT[look.why] : OTHER;
  })();
  const leaveOut = () => {
    if (look && "id" in look) closed.add(look.id);
    next();
  };
  return (
    <dialog
      ref={place} className="gs-look" aria-label="Check what is hidden"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div ref={veil} className="gs-look-veil" onClick={close} />
      <section ref={box} className="gs-look-box">
        <header>
          <button type="button" className="gs-look-round" aria-label="Close" onClick={close}>
            <X size={22} strokeWidth={1.75} />
          </button>
          <div tabIndex={-1} data-about="">
            <b>{look && "name" in look ? look.name : file.name}</b>
            <small>{blocked ? (files.length > 1 ? `${at + 1} of ${files.length}` : "Not sent to the AI") : reading ? (files.length > 1 ? `${at + 1} of ${files.length}: read on your own network` : "Read on your own network") : `${files.length > 1 ? `${at + 1} of ${files.length}: h` : "H"}ighlight what the AI must not see`}</small>
          </div>
        </header>
        {!look ? (
          <div className="gs-look-body" aria-busy>
            <div className="gs-look-paper">
              {[62, 94, 88, 97, 40, 91, 85, 58].map((w, i) => (
                <i key={i} className="gs-look-ghost" style={{ width: `${w}%`, animationDelay: `${i * 70}ms` }} />
              ))}
            </div>
          </div>
        ) : blocked ? (
          <div className={cn("gs-look-body", "gs-look-cannot")}>
            <EyeOff size={34} strokeWidth={1.5} />
            <b>{title}</b>
            <p>{why}</p>
            {stuck === "away" || stuck === "unclear" ? (
              <>
                <button
                  type="button" className="gs-look-pill" data-go
                  onClick={() => {
                    setReading((r) => r && { ...r, problem: undefined, state: "waiting" });
                    setAgain((n) => n + 1);
                  }}
                >
                  Try again
                </button>
                {!!reading?.done && (
                  <button type="button" className="gs-look-pill" onClick={() => void soFar()}>
                    {soFarName(reading.done)}
                  </button>
                )}
                <button type="button" className="gs-look-pill" onClick={leaveOut}>
                  Leave it out
                </button>
              </>
            ) : (
              <button type="button" className="gs-look-pill" data-go onClick={stuck ? leaveOut : next}>
                {at + 1 < files.length ? "Next file" : "OK"}
              </button>
            )}
          </div>
        ) : reading ? (
          <Reading look={look as FileLook} scan={reading} onSoFar={() => void soFar()} />
        ) : (
          <Paper key={`${look.id} ${look.mark}`} look={look} last={at + 1 >= files.length} onReady={finish} onRest={() => setRest(file.id)} />
        )}
      </section>
    </dialog>
  );
}
