"use client";
import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Code2, Download, Play, RotateCw, ShieldAlert, Sparkles } from "lucide-react";
import type { FileMeta } from "@gleamsuite/core";
import { Button, Spinner, useToast } from "@gleamsuite/ui";
import { linkTo, useFileThere, useHome } from "@/lib/inApp";
import { api, errorMessage } from "@/lib/api";
import { useAIStatus } from "@/lib/aiStatus";
import { Editor } from "@/components/code/CodePane";
import { RunFrame } from "@/components/code/RunFrame";
import { changeHere, isScript } from "@/components/code/starts";

const MOST_BYTES = 400_000;

/**
 * Shows an uploaded HTML file as a running page. The page sits in a frame with an origin of its own and no
 * network, so it cannot touch the viewer's account; the server sets the same limits on the page itself.
 * A Python program shows how it is written first, and runs in the same kind of frame when asked to.
 */
export function PageViewer({ id }: { id: string }) {
  const home = useHome();
  const [file, setFile] = React.useState<FileMeta | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [problems, setProblems] = React.useState<string[]>([]);
  const [round, setRound] = React.useState(0);
  const frame = React.useRef<HTMLIFrameElement>(null);
  const loads = React.useRef(0);
  useFileThere(!!file || !!error);
  const [left, setLeft] = React.useState(false);
  const toast = useToast();
  const [taking, setTaking] = React.useState(false);
  const status = useAIStatus();
  const script = !!file && isScript(file);
  const [text, setText] = React.useState<string | null>(null);
  const [runs, setRuns] = React.useState(false);
  const [bad, setBad] = React.useState<number>();
  const start = () => {
    setProblems([]);
    setBad(undefined);
    loads.current = 0;
    setLeft(false);
    setRuns(true);
    setRound((r) => r + 1);
  };
  const change = async (meta: FileMeta) => {
    setTaking(true);
    try {
      const { id: chat } = await changeHere(meta, home.app);
      window.location.assign(home.app ? `/m/c/${chat}` : `/search/${chat}`);
    } catch (err) {
      toast(errorMessage(err), "error");
      setTaking(false);
    }
  };

  React.useEffect(() => {
    api<{ file: FileMeta }>(`/files/${id}`)
      .then(({ file: meta }) => {
        if (meta.kind !== "blob" || !/\.(?:html?|py)$/i.test(meta.name)) throw new Error("This file is not a page or a program");
        if (isScript(meta)) {
          if (meta.size > MOST_BYTES) throw new Error("This program is too long to be shown here. Download it instead.");
          void fetch(`/api/files/${id}/download`)
            .then((res) => (res.ok ? res.text() : Promise.reject(new Error("The program could not be read. Check your connection and reload."))))
            .then(setText)
            .catch((err) => setError(errorMessage(err)));
        }
        setFile(meta);
        document.title = meta.name;
      })
      .catch((err) => setError(errorMessage(err)));
  }, [id]);

  // The page reports its own errors, so a broken page says why instead of staying blank.
  React.useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const text = (e.data as { gsPageError?: unknown } | null)?.gsPageError;
      if (typeof text === "string" && text) setProblems((p) => (p.includes(text) || p.length >= 5 ? p : [...p, text]));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  if (error) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm">{error}</p>
        <Link {...linkTo(home)} className="text-sm font-medium text-accent hover:underline">
          {home.label}
        </Link>
      </div>
    );
  }
  if (!file || (script && text === null)) {
    return (
      <div className="flex h-dvh items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  return (
    <div data-file-page className="flex h-dvh flex-col bg-bg text-text">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface px-3 py-2">
        <Link {...linkTo(home)} aria-label={home.label} className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-text">
          <ArrowLeft size={16} />
        </Link>
        <h1 className="min-w-0 truncate text-sm font-semibold max-md:flex-1">{file.name}</h1>
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted max-md:order-last max-md:basis-full md:flex-1" title="It runs on its own, cut off from your account and from the internet. It can still show anything it likes, so treat what it asks for with care.">
          <ShieldAlert size={14} className="shrink-0" />
          <span className="md:truncate">
            {file.role === "owner" ? `Your ${script ? "program" : "page"}. It runs cut off from your account and from the internet.` : `${script ? "Program" : "Page"} by ${file.ownerName ?? "someone else"}. It is not part of GleamSuite: never type a password into it.`}
          </span>
        </p>
        <Button
          size="sm"
          variant="ghost"
          hidden={script && status?.runCode === false}
          onClick={start}
        >
          {script && !runs ? <Play size={14} /> : <RotateCw size={14} />} <span className={script ? undefined : "max-sm:sr-only"}>{!script ? "Reload" : runs ? "Run again" : "Run"}</span>
        </Button>
        {script && runs && (
          <Button size="sm" variant="ghost" onClick={() => setRuns(false)}>
            <Code2 size={14} /> <span className="max-sm:sr-only">Show the code</span>
          </Button>
        )}
        <Button size="sm" variant="ghost" hidden={!status?.runCode || !status.research} disabled={taking} title="Opens a copy beside a chat, where you say what you want changed" onClick={() => void change(file)}>
          <Sparkles size={14} /> <span className="max-sm:sr-only">Change it in Re:Search</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={() => window.open(`/api/files/${file.id}/download`)}>
          <Download size={14} /> <span className="max-sm:sr-only">Download</span>
        </Button>
      </header>
      {problems.length > 0 && (
        <div className="shrink-0 border-b border-border bg-danger/10 px-4 py-2 text-xs">
          <p className="font-medium text-danger">The {script ? "program" : "page"} reported {problems.length === 1 ? "a problem" : "problems"}:</p>
          <ul className="mt-0.5 list-disc pl-5 text-muted">
            {problems.map((p) => (
              <li key={p} className="break-words">
                {p}
              </li>
            ))}
          </ul>
        </div>
      )}
      {left && (
        <p className="m-auto max-w-md px-6 text-center text-sm text-muted">
          It tried to go to another address, so it was closed. {script ? "Run it again to start over." : "Reload to open it again."}
        </p>
      )}
      {script ? (
        !left && (
          <div className="relative min-h-0 flex-1 bg-surface">
            {runs ? (
              <RunFrame
                key={round} lang="py" text={text ?? ""} name={file.name} keepAs={`file.${file.id}`}
                onTold={(m) => {
                  if (m.t === "left") setLeft(true);
                  if (m.t !== "error") return;
                  setProblems([`${m.text}${m.line ? ` (line ${m.line})` : ""}`]);
                  setBad(m.line);
                }}
              />
            ) : (
              <Editor text={text ?? ""} lang="py" bad={bad} onRun={start} />
            )}
          </div>
        )
      ) : <iframe
        key={round}
        ref={frame}
        title={file.name}
        hidden={left}
        // A page may load once. A second load means it sent itself somewhere else, with whatever was typed into it.
        onLoad={(e) => {
          if (++loads.current === 2) {
            e.currentTarget.src = "about:blank";
            setLeft(true);
          }
        }}
        src={`/api/files/${file.id}/page`}
        // No allow-same-origin: the page gets an origin of its own and cannot reach this site as the viewer.
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />}
    </div>
  );
}
