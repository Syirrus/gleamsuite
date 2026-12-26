"use client";
import { CircleQuestionMark, EyeOff, X, Zap } from "lucide-react";
import { QUICK_DAYS } from "@gleamsuite/core";
import { useOpenTalks, type OpenTalk } from "@/components/assistant/context";

/** What is said of it where it is listed. */
export const stateOf = (t: OpenTalk) => (t.state === "running" ? "Working on it" : t.state === "needs" ? "Waits for you" : null);

/** On the start page: what is worked on, and what stands in no list of topics. */
export function OpenNow() {
  const { list, go, close } = useOpenTalks();
  const rows = list.filter((t) => t.state || t.quick || t.unsaved);
  if (!rows.length) return null;
  return (
    <section aria-label="Still open" className="gs-rise">
      <div className="rs-head">
        <h2>Still open</h2>
      </div>
      <ul className="rs-group gs-glass">
        {rows.map((t) => (
          <li key={t.run}>
            <button type="button" className="rs-row" onClick={() => go(t.run)}>
              <span className="rs-tile">{t.state === "running" ? <span className="gs-pulse size-2.5 rounded-full bg-accent" /> : t.state === "needs" ? <CircleQuestionMark size={19} /> : t.unsaved ? <EyeOff size={18} /> : <Zap size={18} />}</span>
              <span>
                <b>{t.title}</b>
                <small>{[stateOf(t), t.unsaved ? "Not saved" : t.quick ? `Quick question, kept for ${QUICK_DAYS} days` : null].filter(Boolean).join(" · ")}</small>
              </span>
            </button>
            <button type="button" aria-label={`Close "${t.title}"`} title="Close" className="rs-round text-muted hover:text-text" onClick={() => close(t.run)}>
              <X size={17} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
