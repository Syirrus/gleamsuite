"use client";
import * as React from "react";
import { useToast } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { STARTS, beginStart } from "./starts";
import "./code.css";

/** Programs to begin with, as pictures: a click, and it runs. */
export function Starts({ chat, onOpen }: { chat: boolean; onOpen: (made: { id: string; title: string }) => void }) {
  const toast = useToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  const begin = async (id: string) => {
    if (busy) return;
    setBusy(id);
    try {
      onOpen(await beginStart(STARTS.find((s) => s.id === id)!, chat));
    } catch (err) {
      toast(errorMessage(err), "error");
    }
    setBusy(null);
  };
  return (
    <ul className="code-starts">
      {STARTS.map((s) => (
        <li key={s.id}>
          <button type="button" aria-busy={busy === s.id} onClick={() => void begin(s.id)}>
            <img src={`/starts/${s.id}.webp`} alt="" width={480} height={300} loading="lazy" decoding="async" />
            <b>{s.name}</b>
            <small>{s.about}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}
