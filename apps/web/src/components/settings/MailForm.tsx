"use client";
import * as React from "react";
import { Button, Field, Input, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";

export interface MailConfig {
  enabled: boolean;
  source: "settings" | "env" | "none";
  host: string;
  port: number;
  secure: boolean;
  user: string;
  hasPassword: boolean;
  from: string;
}

/** Outgoing mail (SMTP) for the workspace: used for share notices, password reset links and emailing files. */
export function MailForm({ initial }: { initial: MailConfig }) {
  const toast = useToast();
  const [config, setConfig] = React.useState(initial);
  const [host, setHost] = React.useState(initial.host);
  const [port, setPort] = React.useState(String(initial.port));
  const [secure, setSecure] = React.useState(initial.secure);
  const [user, setUser] = React.useState(initial.user);
  const [password, setPassword] = React.useState("");
  const [from, setFrom] = React.useState(initial.from);
  const [busy, setBusy] = React.useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const next = await api<MailConfig>("/settings/mail", {
        method: "PUT",
        body: { host, port: Number(port), secure, user: user || undefined, from, ...(password ? { password } : {}) },
      });
      setConfig(next);
      setPassword("");
      toast("Mail settings saved");
    });
  };

  return (
    <form method="post" onSubmit={save} className="max-w-xl space-y-4">
      <p className="text-sm text-muted">
        With a mail server set up here, people get an email when a file is shared with them, can reset a forgotten password themselves, and can
        email a file from its editor. GleamSuite only sends mail; it does not receive any.
        {config.source === "env" && " The current settings come from the server environment (SMTP_URL); saving here replaces them."}
      </p>
      <div className="grid grid-cols-[1fr_7rem] gap-3">
        <Field label="Mail server (SMTP host)">
          <Input required value={host} onChange={(e) => setHost(e.target.value)} placeholder="smtp.example.com" />
        </Field>
        <Field label="Port">
          <Input required type="number" min={1} max={65535} value={port} onChange={(e) => setPort(e.target.value)} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={secure} onChange={(e) => setSecure(e.target.checked)} />
        Encrypted from the start (usually port 465). Leave off for port 587 or 25, where encryption starts after connecting.
      </label>
      <div className="grid grid-cols-2 gap-3">
        <Field label="User name (if the server needs one)">
          <Input value={user} autoComplete="off" onChange={(e) => setUser(e.target.value)} />
        </Field>
        <Field label="Password" hint={config.hasPassword ? "A password is saved. Leave empty to keep it." : undefined}>
          <Input type="password" value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
        </Field>
      </div>
      <Field label="Sent from" hint={'The address people see, for example: Acme Docs <docs@example.com>'}>
        <Input required value={from} onChange={(e) => setFrom(e.target.value)} placeholder="docs@example.com" />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          Save
        </Button>
        <Button
          type="button"
          disabled={busy || !config.enabled}
          onClick={() =>
            run(async () => {
              const r = await api<{ to: string }>("/settings/mail/test", { method: "POST" });
              toast(`A test message was sent to ${r.to}`);
            })
          }
        >
          Send a test to my address
        </Button>
        {config.source === "settings" && (
          <Button
            type="button"
            variant="danger"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const next = await api<MailConfig>("/settings/mail", { method: "DELETE" });
                setConfig(next);
                setHost(next.host);
                setPort(String(next.port));
                setSecure(next.secure);
                setUser(next.user);
                setFrom(next.from);
                toast("Mail settings removed");
              })
            }
          >
            Remove
          </Button>
        )}
      </div>
      <p className="text-sm text-muted" role="status">
        {config.enabled ? `Outgoing mail is on, through ${config.host}.` : "Outgoing mail is off."}
      </p>
    </form>
  );
}
