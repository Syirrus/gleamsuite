"use client";
import * as React from "react";
import { formatBytes, type User } from "@gleamsuite/core";
import { Button, Dialog, Field, Input, ProgressBar, useToast } from "@gleamsuite/ui";
import { AIRequests } from "./AIRequests";
import { api, errorMessage } from "@/lib/api";

const GB = 1024 ** 3;

export function UsersTable({ initial, meId, mail, signupOpen }: { initial: User[]; meId: string; mail: boolean; signupOpen: boolean }) {
  const toast = useToast();
  const [users, setUsers] = React.useState(initial);
  const [draft, setDraft] = React.useState<Record<string, string>>({});
  /** The person whose password is being set, and the one about to be deactivated. */
  const [setting, setSetting] = React.useState<User | null>(null);
  const [password, setPassword] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [closing, setClosing] = React.useState<User | null>(null);
  const [open, setOpen] = React.useState(signupOpen);
  const [adding, setAdding] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const setSignup = async (next: boolean) => {
    setOpen(next);
    try {
      await api("/settings/signup", { method: "PUT", body: { open: next } });
      toast(next ? "Anyone who can reach this address can now create an account" : "Sign-up is closed. Only admins add people.");
    } catch (err) {
      setOpen(!next);
      toast(errorMessage(err), "error");
    }
  };

  const addPerson = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const typed = String(form.get("password") ?? "");
    setBusy(true);
    try {
      const res = await api<{ user: User; invited: boolean; mailError: string | null }>("/users", {
        body: { name: form.get("name"), email: form.get("email"), ...(typed ? { password: typed } : {}) },
      });
      setUsers((list) => [...list, res.user]);
      setAdding(false);
      if (res.mailError) toast(`The account was made, but the email was not sent: ${res.mailError}. Set a password for them instead.`, "error");
      else toast(res.invited ? `${res.user.name} was sent a link to choose a password` : `Account made. Give ${res.user.name} the password yourself.`);
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const patch = async (id: string, body: object, done: string) => {
    try {
      const { user } = await api<{ user: User }>(`/users/${id}`, { method: "PATCH", body });
      setUsers((list) => list.map((u) => (u.id === id ? user : u)));
      toast(done);
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  return (
    <div className="space-y-3">
      <AIRequests />
      <div className="flex items-center justify-between gap-3 pt-4">
        <h2 className="text-sm font-semibold">People</h2>
        <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
          Add a person
        </Button>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={open} onChange={(e) => void setSignup(e.target.checked)} />
        <span>
          Let people create their own account
          <span className="block text-xs text-muted">Off: only admins add people. On: anyone who can reach this address can sign up.</span>
        </span>
      </label>
      <p className="text-sm text-muted">
        Set how much storage each person may use, change a password, or deactivate an account. A deactivated person is signed out and cannot
        sign in; their files and shares stay as they are, and the account can be reactivated. New accounts start with the DEFAULT_QUOTA_BYTES
        value from the server environment.
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {users.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1 basis-48">
              <div className="truncate text-sm font-medium">
                {u.name} {u.isAdmin && <span className="ml-1 rounded bg-accent/15 px-1.5 py-0.5 text-xs font-medium text-accent">Admin</span>}
                {u.disabled && <span className="ml-1 rounded bg-danger/15 px-1.5 py-0.5 text-xs font-medium text-danger">Deactivated</span>}
              </div>
              <div className="truncate text-xs text-muted">{u.email}</div>
              <ProgressBar className="mt-2" value={u.quotaBytes ? (u.usedBytes / u.quotaBytes) * 100 : 0} />
              <div className="mt-1 text-xs text-muted">
                {formatBytes(u.usedBytes)} of {formatBytes(u.quotaBytes)}
              </div>
            </div>
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const gb = Number(draft[u.id]);
                if (!Number.isFinite(gb) || gb < 0) return toast("Enter a quota in GB", "error");
                patch(u.id, { quotaBytes: Math.round(gb * GB) }, "Quota updated");
              }}
            >
              <Input
                aria-label={`Quota for ${u.name} in GB`}
                type="number"
                min={0}
                step="0.5"
                className="w-24"
                value={draft[u.id] ?? String(Math.round((u.quotaBytes / GB) * 100) / 100)}
                onChange={(e) => setDraft((d) => ({ ...d, [u.id]: e.target.value }))}
              />
              <span className="text-sm text-muted">GB</span>
              <Button type="submit" size="sm">
                Set
              </Button>
            </form>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setPassword("");
                  setShow(false);
                  setSetting(u);
                }}
              >
                Set password
              </Button>
              {mail && !u.disabled && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    try {
                      const r = await api<{ to: string }>(`/users/${u.id}/reset-link`, { method: "POST" });
                      toast(`A reset link was sent to ${r.to}`);
                    } catch (err) {
                      toast(errorMessage(err), "error");
                    }
                  }}
                >
                  Email reset link
                </Button>
              )}
              {u.id !== meId && (
                <Button size="sm" variant="ghost" onClick={() => patch(u.id, { isAdmin: !u.isAdmin }, u.isAdmin ? "Admin role removed" : "Made admin")}>
                  {u.isAdmin ? "Remove admin" : "Make admin"}
                </Button>
              )}
              {u.id !== meId &&
                (u.disabled ? (
                  <Button size="sm" variant="ghost" onClick={() => patch(u.id, { disabled: false }, `${u.name} can sign in again`)}>
                    Reactivate
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" className="text-danger" onClick={() => setClosing(u)}>
                    Deactivate
                  </Button>
                ))}
            </div>
          </li>
        ))}
      </ul>

      {adding && (
        <Dialog open onClose={() => setAdding(false)} title="Add a person" width="max-w-sm">
          <form className="space-y-4" onSubmit={addPerson}>
            <Field label="Name">
              <Input name="name" required maxLength={80} autoFocus autoComplete="off" />
            </Field>
            <Field label="Email">
              <Input name="email" type="email" required autoComplete="off" />
            </Field>
            <Field
              label="Password"
              hint={mail ? "Leave empty to email them a link to choose their own." : "At least 8 characters. Pass it on yourself; they can change it under Settings."}
            >
              <Input name="password" type="password" minLength={8} required={!mail} autoComplete="new-password" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>
                Add
              </Button>
            </div>
          </form>
        </Dialog>
      )}
      {setting && (
        <Dialog open onClose={() => setSetting(null)} title={`Set a new password for ${setting.name}`} width="max-w-sm">
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              await patch(setting.id, { password }, setting.id === meId ? "Your password was changed" : `Password changed. ${setting.name} was signed out everywhere.`);
              setSetting(null);
            }}
          >
            <Field label="New password" hint="At least 8 characters. Tell them the password yourself; it is not emailed.">
              <Input autoFocus required minLength={8} maxLength={200} type={show ? "text" : "password"} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show the password
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" onClick={() => setSetting(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={password.length < 8}>
                Set password
              </Button>
            </div>
          </form>
        </Dialog>
      )}
      {closing && (
        <Dialog
          open
          onClose={() => setClosing(null)}
          title={`Deactivate ${closing.name}?`}
          width="max-w-sm"
          footer={
            <>
              <Button onClick={() => setClosing(null)}>Cancel</Button>
              <Button
                variant="danger"
                onClick={async () => {
                  await patch(closing.id, { disabled: true }, `${closing.name} was deactivated and signed out`);
                  setClosing(null);
                }}
              >
                Deactivate
              </Button>
            </>
          }
        >
          <p className="text-sm">
            {closing.name} is signed out now and cannot sign in again until you reactivate the account. Their files, and what they shared with
            others, stay as they are.
          </p>
        </Dialog>
      )}
    </div>
  );
}
