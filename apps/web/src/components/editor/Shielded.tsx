"use client";
import * as React from "react";
import { Shield, ShieldAlert, ShieldCheck } from "lucide-react";
import { type HeldFile } from "@gleamsuite/core";
import { coverNow, useAnonymizer } from "@/lib/anonymizer";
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

/** What the AI service got and wrote, with labels in place of names. Null where nothing was hidden, or the anonymizer is off. */
export function useCovered(texts: (string | undefined)[], there: boolean): string[] | null {
  const state = useAnonymizer();
  const words = state?.on ? state.words : null;
  const key = texts.join("\u0000");
  return React.useMemo(() => {
    const cover = coverNow();
    if (!there || !words?.length || !cover) return null;
    const all = key.split("\u0000");
    const covered = all.map((t) => cover.cover(t, true));
    return covered.some((t, i) => t !== all[i]) ? covered : null;
  }, [key, words, there]);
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
export function useUnderlined(box: React.RefObject<HTMLElement | null>, on: boolean, text: string) {
  const state = useAnonymizer();
  const words = state?.on ? state.words : null;
  React.useEffect(() => {
    const el = box.current;
    const cover = coverNow();
    if (!on || !el || !words?.length || !cover || typeof Highlight !== "function") return;
    // Once the last words have come in: they stand in pieces of their own until then.
    const timer = setTimeout(() => {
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
    }, 600);
    return () => {
      clearTimeout(timer);
      if (ranges.delete(el)) draw();
    };
  }, [box, on, words, text]);
}
