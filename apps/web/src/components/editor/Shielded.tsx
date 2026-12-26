"use client";
import * as React from "react";
import { Shield, ShieldAlert, ShieldCheck } from "lucide-react";
import { Cover, HIDDEN_LABEL, type HeldFile, type HiddenKind, type LabelledWord } from "@gleamsuite/core";
import { cn } from "@gleamsuite/ui";
import { lookThrough, type Looked } from "@/lib/review";
import "./options.css";

/* The small signs of the anonymizer: beside files, under names in an answer, and where a file was left out. */

/** Beside a file: filled once it was looked through, open when it was not, or changed since. */
export function FileShield({ id, looked, picture, size = 17 }: { id: string; looked: Looked; picture?: boolean; size?: number }) {
  const [Icon, says] = picture
    ? [ShieldAlert, "Stays here: no AI model on your network can read this picture"]
    : looked[id] === "ready"
      ? [ShieldCheck, "Looked through: hidden words stay here"]
      : [Shield, looked[id] === "changed" ? "Changed since you looked through it" : "Not looked through yet"];
  return (
    <span className="gs-shield" data-ready={(!picture && looked[id] === "ready") || undefined} role="img" aria-label={says} title={says}>
      <Icon size={size} strokeWidth={2} />
    </span>
  );
}

/** For a notice about files that were left out: opens them, and then asks the same again with those that were looked through. */
export function LookButton({ files, again, className }: { files: HeldFile[]; again?: (ready: string[]) => void; className?: string }) {
  const todo = files.filter((f) => f.state !== "cannot");
  if (!todo.length) return null;
  return (
    <button
      type="button" className={className}
      onClick={() =>
        void lookThrough(todo).then((ready) => {
          if (ready.length) again?.(ready);
        })
      }
    >
      <ShieldCheck size={16} strokeWidth={2} /> {todo.length > 1 ? `Look through ${todo.length} files` : "Look through it"}
      {again ? " and ask again" : ""}
    </button>
  );
}

const NAMES: ReadonlySet<HiddenKind> = new Set(["person", "company", "place"]);
/** What went to the AI service while an answer was written, with labels in place of what is hidden. Null where nothing was, or it stands in none of the texts. */
export function useCovered(texts: (string | undefined)[], hid: LabelledWord[] | undefined, there = true): string[] | null {
  const key = texts.join("\u0000");
  return React.useMemo(() => {
    if (!there || !hid?.length) return null;
    const cover = coverOf(hid);
    const all = key.split("\u0000");
    const covered = all.map((t) => cover.cover(t, true));
    return covered.some((t, i) => t !== all[i]) ? covered : null;
  }, [key, hid, there]);
}
const covers = new WeakMap<LabelledWord[], Cover>();
function coverOf(hid: LabelledWord[]): Cover {
  let cover = covers.get(hid);
  if (!cover) covers.set(hid, (cover = new Cover(hid.map((w) => ({ ...w, id: "" })))));
  return cover;
}

/**
 * Above an answer with real names in it: says that the AI service never had them, and shows what it had instead.
 * `onPeek` comes once the answer is finished.
 */
export function ShieldNote({ hid, peeks, onPeek, className }: { hid: LabelledWord[] | undefined; peeks: boolean; onPeek?: () => void; className?: string }) {
  const one = hid?.find((w) => w.kind === "person") ?? hid?.find((w) => NAMES.has(w.kind)) ?? hid?.[0];
  if (!one) return null;
  const what = hid!.some((w) => NAMES.has(w.kind)) ? "names" : "words";
  return (
    <div className={cn("gs-shield-note", className)} data-peeks={peeks || undefined}>
      <ShieldCheck size={17} strokeWidth={2} />
      {/* Both stand there, one over the other, so that nothing moves when it is switched. */}
      <span>
        <span aria-hidden={peeks || undefined}>
          The AI only saw labels such as{" "}
          <em className="gs-label">
            {HIDDEN_LABEL[one.kind]} {one.n}
          </em>
          . The real {what} were put back on your side.
        </span>
        <span aria-hidden={!peeks || undefined}>This is what the AI saw and wrote. The real {what} did not go to it.</span>
      </span>
      {onPeek && (
        <button type="button" onClick={onPeek}>
          {peeks ? `Show ${what}` : "Show labels"}
        </button>
      )}
    </div>
  );
}

const NAME = "gs-hidden";
const ranges = new Map<Element, Range[]>();
const draw = () => {
  if (typeof Highlight !== "function" || !CSS.highlights) return;
  const all = [...ranges.values()].flat();
  if (all.length) CSS.highlights.set(NAME, new Highlight(...all));
  else CSS.highlights.delete(NAME);
};
/** A dotted line under the names in a finished answer that the AI service did not see. Nothing in the text itself changes. */
export function useUnderlined(box: React.RefObject<HTMLElement | null>, on: boolean, hid: LabelledWord[] | undefined, text: string) {
  React.useEffect(() => {
    const el = box.current;
    if (!on || !el || !hid?.length || typeof Highlight !== "function") return;
    const cover = coverOf(hid);
    const mark = () => {
      const nodes: { node: Text; at: number }[] = [];
      let all = "";
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        nodes.push({ node: walk.currentNode as Text, at: all.length });
        all += walk.currentNode.textContent;
      }
      const found = cover.hits(all, true).map(({ at, end }) => {
        const range = document.createRange();
        const a = nodes.findLast((n) => n.at <= at)!;
        const b = nodes.findLast((n) => n.at < end)!;
        range.setStart(a.node, at - a.at);
        range.setEnd(b.node, end - b.at);
        return range;
      });
      ranges.set(el, found);
      draw();
    };
    // Once the last words have come in: the text is written anew with each of them.
    let timer = setTimeout(mark, 300);
    const watch = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(mark, 300);
    });
    watch.observe(el, { childList: true, subtree: true });
    return () => {
      clearTimeout(timer);
      watch.disconnect();
      if (ranges.delete(el)) draw();
    };
  }, [box, on, hid, text]);
}
