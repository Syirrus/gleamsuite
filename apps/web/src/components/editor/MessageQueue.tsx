"use client";
import * as React from "react";
import { Check, Clock, CornerDownRight, Pencil, Play, Sparkles, X, Zap } from "lucide-react";
import { IconButton, cn } from "@gleamsuite/ui";

/** A message written while the assistant works: it waits its turn, or with `now` goes in at the assistant's next step. */
export interface QueuedMessage {
  id: string;
  text: string;
  now?: boolean;
}

/** A message that went into running work, and how the assistant took it. */
export interface AddedMessage {
  id: string;
  text: string;
  /** Null until the assistant has read it. */
  when: "now" | "next" | null;
  reply: string;
}

/** Why the queue is not moving: a new request would throw away what waits on the person. */
export type QueueHold = "question" | "review" | "paused" | null;

export const MAX_QUEUED = 20;
export const newMessage = (text: string, now = false): QueuedMessage => ({
  id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
  text: text.trim(),
  now,
});

/** Messages to go in now come first, in the order they were sent; the rest keep theirs. */
export const nowFirst = (list: QueuedMessage[]) => [...list.filter((m) => m.now), ...list.filter((m) => !m.now)];

const LEAVE_MS = 200;

/** The items, with each one that was taken away kept a moment longer so it can fold away. */
function useLeaving(items: QueuedMessage[]): { item: QueuedMessage; leaving: boolean }[] {
  const [gone, setGone] = React.useState<{ item: QueuedMessage; at: number }[]>([]);
  const before = React.useRef(items);
  // Before the browser paints, so a leaving item never blinks out first.
  React.useLayoutEffect(() => {
    const left = before.current.map((item, at) => ({ item, at })).filter(({ item }) => !items.some((i) => i.id === item.id));
    before.current = items;
    if (!left.length) return;
    setGone((g) => [...g, ...left]);
    // Not cleared when the list changes again: each one that left still has to go.
    setTimeout(() => setGone((g) => g.filter((x) => !left.includes(x))), LEAVE_MS);
  }, [items]);
  const shown = items.map((item) => ({ item, leaving: false }));
  for (const { item, at } of gone) {
    if (!items.some((i) => i.id === item.id)) shown.splice(Math.min(at, shown.length), 0, { item, leaving: true });
  }
  return shown;
}

const HOLDS: Record<Exclude<QueueHold, null>, string> = {
  question: "Waits for your answer to the question",
  review: "Waits until you apply or discard the changes",
  paused: "Paused",
};

/** The messages waiting their turn, on a tray that slides out from behind the box they were written in. */
export function QueueTray({
  items, running, hold, page, onNow, onEdit, onRemove, onContinue,
}: {
  items: QueuedMessage[];
  running: boolean;
  hold: QueueHold;
  page: boolean;
  onNow: (id: string) => void;
  onEdit: (item: QueuedMessage) => void;
  onRemove: (id: string) => void;
  onContinue: () => void;
}) {
  const shown = useLeaving(items);
  if (!shown.length) return null;
  const held = !running && hold;
  return (
    <section
      aria-label="Queued messages"
      className={cn("gs-queue gs-glass -mb-3 overflow-hidden border border-b-0 border-border bg-surface-2 pb-3", page ? "mx-4 rounded-t-2xl" : "mx-2 rounded-t-xl")}
    >
      {held && (
        <div className="gs-rise flex items-center gap-2 px-3 pt-2 text-xs text-muted">
          <span className="min-w-0 flex-1">{HOLDS[held]}</span>
          {held === "paused" && (
            <button type="button" onClick={onContinue} className="inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 font-medium text-accent transition-colors hover:bg-accent/12">
              <Play size={11} className="fill-current" /> Continue
            </button>
          )}
        </div>
      )}
      <ul className="max-h-40 overflow-y-auto py-1">
        {shown.map(({ item, leaving }) => (
          <li key={item.id} aria-hidden={leaving || undefined} inert={leaving} className={cn("gs-queue-row", leaving && "gs-leave")}>
            <div>
              <div className="group flex items-center gap-2 py-1 pl-3 pr-1.5 text-xs">
                {item.now ? <Zap size={13} className="gs-pop shrink-0 fill-current text-accent" /> : <Clock size={13} className="shrink-0 text-muted" />}
                <span className="line-clamp-2 min-w-0 flex-1 break-words text-text" title={item.text}>
                  {item.text}
                </span>
                {item.now ? (
                  <span className="gs-shimmer shrink-0 px-1 font-medium" title="The assistant reads it as soon as the step it is on ends">
                    At next step
                  </span>
                ) : (
                  <>
                    {running && (
                      <button
                        type="button"
                        onClick={() => onNow(item.id)}
                        title="Hand it to the assistant at its next step, without stopping its work"
                        className="shrink-0 rounded-full px-2 py-1 font-medium text-accent transition-colors hover:bg-accent/12"
                      >
                        Send now
                      </button>
                    )}
                    <IconButton label="Edit message" onClick={() => onEdit(item)} className="size-6 text-muted hover:text-text">
                      <Pencil size={12} />
                    </IconButton>
                  </>
                )}
                <IconButton label="Remove message" onClick={() => onRemove(item.id)} className="size-6 text-muted hover:text-text">
                  <X size={13} />
                </IconButton>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What was added to the running work, with the assistant's word on each. */
export function AddedMessages({ items, running }: { items: AddedMessage[]; running: boolean }) {
  if (!items.length) return null;
  return (
    <ul aria-label="Messages you added" className="space-y-2">
      {items.map((m) => (
        <li key={m.id} className="gs-added rounded-xl border border-accent/25 bg-accent/8 px-3 py-2 text-sm">
          <p className="flex gap-2">
            <CornerDownRight size={14} className="mt-[3px] shrink-0 text-accent" />
            <span className="line-clamp-4 min-w-0 whitespace-pre-wrap break-words">{m.text}</span>
          </p>
          <div className="mt-1.5 flex gap-2 text-xs text-muted" aria-live="polite">
            {m.when ? (
              <>
                {m.reply ? <Sparkles size={13} className="gs-pop ml-px mt-0.5 shrink-0 text-accent" /> : <Check size={13} className="gs-pop ml-px mt-0.5 shrink-0 text-accent" />}
                <span className="gs-rise min-w-0 break-words leading-relaxed">
                  {m.reply || (m.when === "next" ? "Up next" : "Read, and part of this request")}
                </span>
                {m.reply && (
                  <span className="gs-rise ml-auto h-fit shrink-0 rounded-full bg-accent/12 px-2 py-0.5 text-[11px] font-medium text-accent">{m.when === "next" ? "Up next" : running ? "Working it in" : "Included"}</span>
                )}
              </>
            ) : running ? (
              <span className="gs-shimmer ml-[22px] font-medium">Reading it</span>
            ) : (
              <span className="ml-[22px]">Not answered</span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
