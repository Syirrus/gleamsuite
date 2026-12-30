"use client";
import * as React from "react";
import type { CodeLang } from "@gleamsuite/core";
import { PYTHON_VERSION, isPythonFile } from "@gleamsuite/core/code-python";

/** What a running program tells. */
export type Told =
  | { t: "error"; text: string; line?: number }
  | { t: "log"; text: string; warn?: boolean }
  | { t: "picture"; src: string }
  | { t: "stands"; empty: boolean }
  | { t: "keep"; data: string }
  | { t: "clear" | "left" | "escape" | "runs" };

const KEPT = "gleamsuite.code.kept.";
/** Reads what came out of the frame. A stranger's program can say anything here, so only what is expected goes on. */
function heard(data: unknown): Told | null {
  const m = data as Record<string, unknown> | null;
  if (typeof m !== "object" || m?.gsRun !== 1) return null;
  const text = typeof m.text === "string" ? m.text.slice(0, 4_000) : "";
  if (m.t === "error") return { t: "error", text: text || "Something went wrong", ...(Number.isInteger(m.line) && (m.line as number) > 0 ? { line: m.line as number } : {}) };
  if (m.t === "log") return { t: "log", text, ...(m.warn ? { warn: true } : {}) };
  if (m.t === "picture") return typeof m.src === "string" && m.src.length < 400_000 && /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(m.src) ? { t: "picture", src: m.src } : null;
  if (m.t === "stands") return { t: "stands", empty: m.empty === true };
  if (m.t === "keep") return typeof m.data === "string" && m.data.length < 120_000 ? { t: "keep", data: m.data } : null;
  return m.t === "clear" || m.t === "left" || m.t === "escape" ? { t: m.t } : null;
}

/** Python asks for the files it consists of, since its frame can load nothing. It gets those, and nothing else there is. */
async function handIn(frame: HTMLIFrameElement, m: { n?: unknown; file?: unknown }) {
  const to = frame.contentWindow;
  if (typeof m.n !== "number") return;
  let data: ArrayBuffer | null = null;
  try {
    const res = isPythonFile(m.file) ? await fetch(`/kit/python/${PYTHON_VERSION}/${m.file}`, { credentials: "same-origin" }) : null;
    if (res?.ok) data = await res.arrayBuffer();
  } catch {
    /* it says so itself */
  }
  to?.postMessage({ n: m.n, data }, "*", data ? [data] : []);
}

/**
 * Runs a program in a frame with an origin of its own: it cannot read this page or its account, and nothing gets in or
 * out of it. See packages/core/src/code-run.ts. Taking it off the page ends the program.
 */
export function RunFrame({ lang, text, name, keepAs, onTold }: { lang: CodeLang; text: string; name: string; /** Where what it stores is kept while this tab is open. */ keepAs: string; onTold: (told: Told) => void }) {
  const frame = React.useRef<HTMLIFrameElement>(null);
  const tell = React.useRef(onTold);
  React.useLayoutEffect(() => {
    tell.current = onTold;
  });
  React.useEffect(() => {
    let gone = false;
    let sent = false;
    let count = 0;
    const builder = import("@gleamsuite/core/code-run");
    const start = async (at: unknown) => {
      const { buildPage } = await builder;
      if (gone || sent) return;
      let kept: Record<string, string> | undefined;
      try {
        kept = JSON.parse(sessionStorage.getItem(KEPT + keepAs) ?? "null") ?? undefined;
      } catch {
        /* nothing was kept */
      }
      const built = buildPage({ lang, text, name, kit: `${window.location.origin}/kit/`, report: true, ...(typeof at === "number" ? { at } : {}), kept });
      if (built.problem) return tell.current({ t: "error", ...built.problem });
      sent = true;
      frame.current?.contentWindow?.postMessage({ doc: built.doc }, "*");
      tell.current({ t: "runs" });
      // Keys go to the game, unless the person is writing something.
      if (!document.activeElement?.matches("input, textarea, [contenteditable]")) frame.current?.focus({ preventScroll: true });
    };
    const fail = () => !gone && tell.current({ t: "error", text: "The program could not be started. Check your connection and run it again." });
    const listen = (e: MessageEvent) => {
      if (!frame.current) return;
      // A page that was just left has no window any more.
      if (e.source !== frame.current.contentWindow) return void (e.source === null && sent && heard(e.data)?.t === "left" && tell.current({ t: "left" }));
      if (!sent) {
        const m = e.data as { t?: unknown; at?: unknown } | null;
        if (m?.t === "ready") start(m.at).catch(fail);
        return;
      }
      if (lang === "py" && e.data?.gsRun === 1 && e.data.t === "want") return void (++count <= 200 && handIn(frame.current, e.data));
      const m = heard(e.data);
      if (!m || ++count > 2_000) return;
      if (m.t !== "keep") return tell.current(m);
      try {
        sessionStorage.setItem(KEPT + keepAs, m.data);
      } catch {
        /* full: it lasts as long as the program runs */
      }
    };
    window.addEventListener("message", listen);
    if (frame.current) frame.current.src = "/kit/frame.html";
    builder.catch(fail);
    return () => {
      gone = true;
      window.removeEventListener("message", listen);
    };
  }, [lang, text, name, keepAs]);
  // No allow-same-origin, ever: with it the program would be part of this page.
  return <iframe ref={frame} title={name} className="code-frame" sandbox="allow-scripts allow-pointer-lock" allow="gamepad" referrerPolicy="no-referrer" />;
}
