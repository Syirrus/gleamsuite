"use client";
import * as React from "react";
import { ChevronRight, Code2, TriangleAlert } from "lucide-react";
import { applyChanges, codeName, madeWith, saidParts } from "@gleamsuite/core";
import { StreamedMarkdown } from "@/components/editor/StreamedMarkdown";
import { paint } from "./paint";
import { CodeContext } from "./useCode";
import "./code.css";

type Props = React.ComponentProps<typeof StreamedMarkdown> & {
  /** The place of the exchange in the conversation. */
  turn: number;
};
const lines = (text: string) => text.split("\n").length;
const count = (n: number) => `${n.toLocaleString("en")} line${n === 1 ? "" : "s"}`;

/** An answer; a program in it is a card that opens it, and never a wall of code. */
export function Said({ turn, ...props }: Props) {
  const code = React.useContext(CodeContext);
  const { instead, streaming, onWhole } = props;
  // Until it says what is in it, a block that opens is not shown as an empty one.
  const text = code && streaming ? props.text.replace(/(^|\n)[ \t]*(?:`{1,}|~{1,})[\w+-]*[ \t]*$/, "") : props.text;
  // A sign of a block, before more is worked out: most answers have none.
  const parts = React.useMemo(() => (code && !instead && /^\s*(?:```|~~~)/m.test(text) ? saidParts(text) : null), [!code, instead, text]);
  // The card takes the place of the code at once; the words after it come in like any others.
  const early = !parts || !parts.after;
  React.useEffect(() => {
    if (parts && !parts.before && !parts.after) onWhole?.(!streaming);
  }, [parts, streaming, onWhole]);
  // The words before it are the same ones all along, so they are not written out again when the program begins.
  if (!code || !parts) return <><StreamedMarkdown key="before" {...props} text={text} /></>;
  return (
    <>
      {parts.before && <StreamedMarkdown key="before" {...props} text={parts.before} streaming={streaming && early && !parts.block.text} onWhole={early ? onWhole : undefined} />}
      <Card turn={turn} parts={parts} streaming={!!streaming} />
      {parts.after && <StreamedMarkdown {...props} text={parts.after} />}
    </>
  );
}

function Card({ turn, parts, streaming }: { turn: number; parts: NonNullable<ReturnType<typeof saidParts>>; streaming: boolean }) {
  const code = React.useContext(CodeContext)!;
  const { block, change, lang } = parts;
  const seat = String(turn);
  const done = code.versions.find((x) => x.seat === seat);
  // Its version is there once the answer is whole. Until then the card stays as it is, while the words after it come in.
  const writing = streaming && (block.open || !done);
  const v = writing ? undefined : done;
  const before = change ? code.versions.findLast((x) => x.turn < turn || (x.turn === turn && x.seat === `${turn}:0`)) : undefined;
  const name = v?.name ?? (lang && codeName(lang, block.text)) ?? before?.name ?? "New program";
  const src = code.pictures.get(seat);
  const trouble = code.troubles.get(seat);
  const card = React.useRef<HTMLButtonElement>(null);
  const had = React.useRef(!!src);
  // The picture comes a while after the answer. Whoever was at the end of the chat still is.
  React.useLayoutEffect(() => {
    if (had.current || !src) return;
    had.current = true;
    const grown = card.current?.querySelector(".code-shot")?.clientHeight ?? 0;
    let box = card.current?.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (box && grown && box.scrollHeight - box.scrollTop - box.clientHeight - grown < 80) box.scrollTo({ top: box.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [src]);
  const open = code.open && code.shown?.seat === seat;
  const tail = React.useMemo(() => {
    if (!writing) return null;
    // Of a change only what is new is shown, not what it is looked for by.
    const text = change ? block.text.replace(/^<{5,} SEARCH[\s\S]*?(?:^={5,}[^\n]*\n?|$(?![\s\S]))/gm, "").replace(/^>{5,}[^\n]*$/gm, "") : block.text;
    return paint(text.split("\n").slice(-7).join("\n"), lang ?? before?.lang ?? "js");
  }, [writing, change, block.text, lang, before?.lang]);
  const made = change && writing ? applyChanges(before?.text ?? "", block.text).made : 0;
  return (
    <button ref={card} type="button" className="code-card" data-open={open || undefined} data-writing={writing || undefined} disabled={writing || !v} aria-label={writing ? `Writing ${name}` : `Open ${name}`} onClick={() => code.look(seat)}>
      {tail ? (
        <span className="code-tail" aria-hidden>
          <span dangerouslySetInnerHTML={{ __html: tail.map((l) => `<b>${l || " "}</b>`).join("") }} />
        </span>
      ) : (
        src && <img src={src} alt="" className="code-shot" />
      )}
      <span className="code-card-row">
        <span className="code-tile" data-bad={trouble && !writing ? "" : undefined}>
          {trouble && !writing ? <TriangleAlert size={19} strokeWidth={1.75} /> : <Code2 size={20} strokeWidth={1.75} />}
        </span>
        <span>
          <b>{name}</b>
          <small role={writing ? "status" : undefined}>
            {writing
              ? change ? (made ? `Changing it · ${made} done` : "Changing it") : `Writing · ${count(lines(block.text))}`
              : v ? `${madeWith(v.lang, v.text)} · ${count(lines(v.text))} · version ${v.n}${trouble ? " · has a mistake" : ""}` : "There was no program here to change"}
          </small>
        </span>
        {v && !writing && <ChevronRight size={20} strokeWidth={1.75} className="code-go" />}
      </span>
    </button>
  );
}
