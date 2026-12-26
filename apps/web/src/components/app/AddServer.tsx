"use client";
import * as React from "react";
import { Check, Copy, FileKey2, ShieldAlert } from "lucide-react";
import { guideFor, type AddonServer } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { addServer, confirmServer, connectServer, disk, machine } from "@/lib/addons";
import { errorMessage } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { Sheet } from "./Sheet";

type Way = "made" | "own" | "password";
type Step = "who" | "key" | "where" | "sure" | "done";

const WAYS: { way: Way; label: string; about: string }[] = [
  { way: "made", label: "Make a key for me", about: "Safest. The secret half never leaves Sys:Admin." },
  { way: "own", label: "Use my own key", about: "Paste it or choose the file." },
  { way: "password", label: "Use a password", about: "Used once, to put a key on the server." },
];

/** Something to take to a terminal, with a button to copy it. */
export function Line({ text, label, wrap }: { text: string; label: string; /** Shown in full, where every letter counts. */ wrap?: boolean }) {
  const toast = useToast();
  return (
    <div className="app-code" data-wrap={wrap || undefined}>
      <code>{text}</code>
      <button type="button" className="app-ic" aria-label={label} onClick={async () => ((await copyText(text)) ? toast("Copied") : toast("Could not copy", "error"))}>
        <Copy size={19} strokeWidth={1.75} />
      </button>
    </div>
  );
}

/** Keys and passwords travel from here to the server of GleamSuite. Without https anyone in between can read them. */
const Open = () =>
  typeof window !== "undefined" && window.location.protocol === "http:" && !/^(localhost|127\.|\[::1\])/.test(window.location.hostname) ? (
    <p className="app-note" data-bad>
      <ShieldAlert size={19} strokeWidth={1.75} className="mt-0.5 shrink-0" />
      <span>This page is not encrypted: its address starts with http. Others on the way could read what you type here. Use “Make a key for me”, or open GleamSuite with https.</span>
    </p>
  ) : null;

/** Adds a server, step by step. One that was begun before goes on where it stopped. */
export function AddServer({ begun, onClose, onAsk }: { begun?: AddonServer; onClose: () => void; /** To a question about the new server. */ onAsk?: (server: AddonServer) => void }) {
  const [server, setServer] = React.useState<AddonServer | null>(begun ?? null);
  const [step, setStep] = React.useState<Step>(!begun ? "who" : begun.way === "made" && !begun.host ? "key" : "where");
  const [way, setWay] = React.useState<Way>(begun?.way === "own" ? "own" : "made");
  const [name, setName] = React.useState("");
  const [key, setKey] = React.useState("");
  const [phrase, setPhrase] = React.useState("");
  const [host, setHost] = React.useState(begun?.host ? `${begun.host}${begun.port === 22 ? "" : `:${begun.port}`}` : "");
  const [user, setUser] = React.useState(begun?.user || "root");
  const [password, setPassword] = React.useState("");
  const [there, setThere] = React.useState(false);
  const [shown, setShown] = React.useState<{ fingerprint: string; file: string; known: boolean } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  // Each step begins at its top.
  const top = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => void top.current?.closest(".app-sheet")?.scrollTo(0, 0), [step]);
  const to = (next: Step) => {
    setProblem(null);
    setStep(next);
  };
  const attempt = async (what: () => Promise<void>) => {
    if (busy) return;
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
  const submit = (what: () => Promise<void>) => (e: React.FormEvent) => {
    e.preventDefault();
    void attempt(what);
  };
  const steps: Step[] = way === "password" ? ["who", "where"] : ["who", "key", "where"];
  const at = steps.indexOf(step) + 1;
  const count = !begun && at > 0 && <p className="app-hint px-1.5">{`Step ${at} of ${steps.length}`}</p>;
  const trouble = problem && (
    <p role="alert" className="app-note" data-bad>
      <span>{problem}</span>
    </p>
  );
  const go = (label: string, ready = true) => (
    <button type="submit" className="app-btn" data-go data-wide disabled={busy || !ready}>
      {label}
    </button>
  );
  const running = server && `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '${server.publicKey}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`;

  return (
    <Sheet label="Add a server" onClose={onClose}>
      {(close) => (
        <>
          <span ref={top} hidden />
          {step === "who" ? (
            <form
              className="app-form"
              onSubmit={submit(async () => {
                if (way === "own") return to("key");
                setServer(await addServer({ name }));
                to(way === "made" ? "key" : "where");
              })}
            >
              {count}
              <h2>Which server is it?</h2>
              <label>
                <span>Name</span>
                <input className="app-field" value={name} maxLength={60} placeholder="web-01" autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setName(e.target.value)} />
                <small>For you and the AI. How to reach it comes later, and the AI is not told.</small>
              </label>
              <div role="radiogroup" aria-label="How Sys:Admin signs in" className="grid gap-2.5">
                <span className="px-1.5 font-semibold">How Sys:Admin signs in</span>
                {WAYS.map((w) => (
                  <button key={w.way} type="button" role="radio" aria-checked={way === w.way} className="app-pick" onClick={() => setWay(w.way)}>
                    <span>
                      {w.label}
                      <small>{w.about}</small>
                    </span>
                    <i aria-hidden>{way === w.way && <Check size={16} strokeWidth={2.6} />}</i>
                  </button>
                ))}
              </div>
              {trouble}
              {go("Next", !!name.trim())}
            </form>
          ) : step === "key" && way === "own" ? (
            <form
              className="app-form"
              onSubmit={submit(async () => {
                setServer(await addServer({ name, key, ...(phrase ? { passphrase: phrase } : {}) }));
                setKey("");
                setPhrase("");
                to("where");
              })}
            >
              {count}
              <h2>Your key for {name}</h2>
              <Open />
              <label>
                <span>Private key</span>
                <textarea
                  className="app-field app-key" rows={5} value={key} placeholder={"-----BEGIN OPENSSH PRIVATE KEY-----"} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} data-1p-ignore
                  onChange={(e) => setKey(e.target.value)}
                />
              </label>
              <label className="app-btn relative">
                <FileKey2 size={20} strokeWidth={1.75} /> Choose the file
                <input
                  type="file" className="absolute inset-0 opacity-0" aria-label="Choose the key file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    if (file.size > 20_000) return setProblem("This file is too large to be a key.");
                    void file.text().then(setKey, () => setProblem("The file could not be read."));
                  }}
                />
              </label>
              <label>
                <span>Passphrase, if the key has one</span>
                <input className="app-field" type="password" value={phrase} autoComplete="off" onChange={(e) => setPhrase(e.target.value)} />
                <small>Both are kept encrypted in Sys:Admin. The AI never sees them.</small>
              </label>
              {trouble}
              {go("Next", !!key.trim())}
            </form>
          ) : step === "key" && server ? (
            <form className="app-form" onSubmit={(e) => (e.preventDefault(), to("where"))}>
              {count}
              <h2>Put this key on {server.name}</h2>
              <div className="app-seg" role="radiogroup" aria-label="The server" style={{ margin: 0 }}>
                <button type="button" role="radio" aria-checked={!there} onClick={() => setThere(false)}>
                  New droplet
                </button>
                <button type="button" role="radio" aria-checked={there} onClick={() => setThere(true)}>
                  It already runs
                </button>
              </div>
              {there ? (
                <>
                  <p className="px-1.5">Sign in to the server as you always do, and run this line as the user that Sys:Admin should sign in as:</p>
                  <Line text={running!} label="Copy the line" />
                </>
              ) : (
                <>
                  <p className="px-1.5">When you create it at DigitalOcean, choose “SSH Key”, then “New SSH Key”, and paste this. Other providers ask for a public key in the same way.</p>
                  <Line text={server.publicKey} label="Copy the key" />
                </>
              )}
              <p className="app-hint px-1.5">This is the public half, which may be seen by anyone. The secret half stays encrypted in Sys:Admin.</p>
              {go("It is there")}
            </form>
          ) : step === "where" && server ? (
            <form
              className="app-form"
              onSubmit={submit(async () => {
                setShown(await connectServer(server.id, { host, user }));
                to("sure");
              })}
            >
              {count}
              <h2>Where is {server.name}?</h2>
              {way === "password" && <Open />}
              <label>
                <span>Address</span>
                <input className="app-field" value={host} maxLength={300} placeholder="203.0.113.5 or web.example.com" inputMode="url" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setHost(e.target.value)} />
                <small>A name or number on the internet or in your Tailscale. With another port than 22: address:port.</small>
              </label>
              <label>
                <span>User</span>
                <input className="app-field" value={user} maxLength={64} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setUser(e.target.value)} />
                <small>On a new droplet this is root. It decides what Sys:Admin may see.</small>
              </label>
              {way === "password" && (
                <label>
                  <span>Password</span>
                  <input className="app-field" type="password" value={password} autoComplete="off" onChange={(e) => setPassword(e.target.value)} />
                  <small>Sent once you have said that it is your server, and then forgotten.</small>
                </label>
              )}
              {trouble}
              {go(busy ? "Connecting" : "Connect", !!host.trim() && !!user.trim() && (way !== "password" || !!password))}
              {begun && way !== "password" && (
                <button type="button" className="app-link" onClick={() => setWay("password")}>
                  Put the key there with a password
                </button>
              )}
              {begun && begun.way === "made" && (
                <button type="button" className="app-link" onClick={() => to("key")}>
                  Show the key again
                </button>
              )}
            </form>
          ) : step === "sure" && server && shown ? (
            <form
              className="app-form"
              onSubmit={submit(async () => {
                setServer(await confirmServer(server.id, { fingerprint: shown.fingerprint, ...(way === "password" ? { password } : {}) }));
                setPassword("");
                to("done");
              })}
            >
              <h2>Is this your server?</h2>
              <p className="px-1.5">It answered at {host} and shows this fingerprint. Nothing was sent to it yet.</p>
              <div className="app-code" data-wrap>
                <code>{shown.fingerprint}</code>
              </div>
              {shown.known ? (
                <p className="px-1.5">You have said before that a server with this fingerprint is yours.</p>
              ) : (
                <>
                  <p className="px-1.5">To be sure that nobody stands in between, compare it with what the server itself says. Run this there, for example in the console on the website of your provider:</p>
                  <Line text={`ssh-keygen -lf ${shown.file}`} label="Copy the command" />
                </>
              )}
              {trouble}
              {problem && (
                <button type="button" className="app-link" onClick={() => to("where")}>
                  Change the {way === "password" ? "address, user or password" : "address or user"}
                </button>
              )}
              <div className="app-two" style={{ padding: 0 }}>
                <button type="button" className="app-btn" onClick={close}>
                  Not now
                </button>
                {go(busy ? "Signing in" : "It matches")}
              </div>
            </form>
          ) : server?.about ? (
            <div className="app-form">
              <h2>{server.name} is connected</h2>
              <About server={server} />
              {!server.about.admin && <p className="app-hint px-1.5">{server.user} has no admin rights there, so some logs cannot be read.</p>}
              <div className="app-two" style={{ padding: 0 }}>
                <button type="button" className="app-btn" onClick={close}>
                  Done
                </button>
                <button type="button" className="app-btn" data-go onClick={() => (close(), onAsk?.(server))}>
                  Ask about it
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </Sheet>
  );
}

/** What the server said of itself. */
export function About({ server }: { server: AddonServer }) {
  const { about } = server;
  if (!about) return null;
  const guide = guideFor(about.os);
  return (
    <dl className="app-about">
      <dt>System</dt>
      <dd>{about.os}</dd>
      {guide && (
        <>
          <dt>Guide</dt>
          <dd>{guide.newer ? `${guide.name}, checked for ${guide.versions}` : `${guide.name} ${guide.versions}`}</dd>
        </>
      )}
      <dt>Machine</dt>
      <dd>{machine(about)}</dd>
      <dt>Disk</dt>
      <dd>
        {disk(about)}
        <i aria-hidden>
          <i style={{ width: `${Math.min(100, (about.diskUsedGb / Math.max(1, about.diskGb)) * 100)}%` }} data-full={about.diskUsedGb / Math.max(1, about.diskGb) > 0.9 || undefined} />
        </i>
      </dd>
    </dl>
  );
}
