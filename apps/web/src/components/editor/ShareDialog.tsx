"use client";
import * as React from "react";
import { Copy, Link2, Lock, Trash2 } from "lucide-react";
import type { PermissionEntry, Role, ShareLink } from "@gleamsuite/core";
import { Avatar, Button, Dialog, Field, IconButton, Input, Select, Spinner, useToast } from "@gleamsuite/ui";
import { colorFor } from "@gleamsuite/core";
import { copyText } from "@/lib/clipboard";
import { api, errorMessage } from "@/lib/api";

interface Sharing {
  owner: { id: string; name: string; email: string };
  permissions: PermissionEntry[];
  links: ShareLink[];
}

type GrantRole = Exclude<Role, "owner">;

const ROLE_LABEL: Record<GrantRole, string> = { viewer: "Viewer", commenter: "Commenter", editor: "Editor" };

function RoleSelect({ value, onChange, disabled }: { value: GrantRole; onChange: (r: GrantRole) => void; disabled?: boolean }) {
  return (
    <Select aria-label="Role" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as GrantRole)}>
      {(Object.keys(ROLE_LABEL) as GrantRole[]).map((r) => (
        <option key={r} value={r}>
          {ROLE_LABEL[r]}
        </option>
      ))}
    </Select>
  );
}

/** People and link sharing for a file or folder. Only owners can change anything. */
export function ShareDialog({
  fileId, fileName, canManage, onClose,
}: { fileId: string; fileName: string; canManage: boolean; onClose: () => void }) {
  const toast = useToast();
  const [data, setData] = React.useState<Sharing | null>(null);
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<GrantRole>("editor");
  const [linkRole, setLinkRole] = React.useState<GrantRole>("viewer");
  const [linkPassword, setLinkPassword] = React.useState("");
  const [linkExpiry, setLinkExpiry] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      setData(await api<Sharing>(`/files/${fileId}/sharing`));
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }, [fileId, toast]);

  React.useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const invite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    run(async () => {
      await api(`/files/${fileId}/permissions`, { method: "PUT", body: { email: email.trim(), role } });
      setEmail("");
    });
  };

  const createLink = () =>
    run(async () => {
      await api(`/files/${fileId}/links`, {
        body: {
          role: linkRole,
          password: linkPassword || undefined,
          expiresAt: linkExpiry ? new Date(linkExpiry).toISOString() : undefined,
        },
      });
      setLinkPassword("");
      setLinkExpiry("");
    });

  const copy = async (token: string) => {
    const done = await copyText(`${window.location.origin}/s/${token}`);
    toast(done ? "Link copied" : "Could not copy. Select the link and copy it by hand.", done ? undefined : "error");
  };

  return (
    <Dialog open onClose={onClose} title={`Share "${fileName}"`} width="max-w-xl">
      {!data ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : (
        <div className="space-y-6">
          {!canManage && <p className="rounded-md bg-surface-2 px-3 py-2 text-sm text-muted">Only the owner can change who has access.</p>}

          <section>
            <h3 className="mb-2 text-sm font-semibold">People with access</h3>
            {canManage && (
              <form onSubmit={invite} className="mb-3 flex flex-wrap gap-2">
                {/* On phones the address gets a row to itself, so it is not squeezed by the role and the button. */}
                <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
                  <Input type="email" required placeholder="Add people by email" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <RoleSelect value={role} onChange={setRole} />
                <Button type="submit" variant="primary" disabled={busy}>
                  Add
                </Button>
              </form>
            )}
            <ul className="divide-y divide-border">
              <li className="flex items-center gap-3 py-2">
                <Avatar name={data.owner.name} color={colorFor(data.owner.id)} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{data.owner.name}</div>
                  <div className="truncate text-xs text-muted">{data.owner.email}</div>
                </div>
                <span className="text-sm text-muted">Owner</span>
              </li>
              {data.permissions.map((p) => (
                <li key={p.userId} className="flex items-center gap-3 py-2">
                  <Avatar name={p.name} color={colorFor(p.userId)} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{p.name}</div>
                    <div className="truncate text-xs text-muted">{p.email}</div>
                  </div>
                  {canManage ? (
                    <>
                      <RoleSelect
                        value={p.role as GrantRole}
                        disabled={busy}
                        onChange={(r) => run(() => api(`/files/${fileId}/permissions`, { method: "PUT", body: { email: p.email, role: r } }))}
                      />
                      <IconButton label={`Remove ${p.name}`} onClick={() => run(() => api(`/files/${fileId}/permissions/${p.userId}`, { method: "DELETE" }))}>
                        <Trash2 size={15} />
                      </IconButton>
                    </>
                  ) : (
                    <span className="text-sm text-muted">{ROLE_LABEL[p.role as GrantRole]}</span>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h3 className="mb-1 text-sm font-semibold">Share links</h3>
            <p className="mb-3 text-xs text-muted">Anyone with a link gets the link's role without signing in. Without links the file stays private.</p>
            <ul className="mb-3 space-y-2">
              {data.links.map((l) => (
                <li key={l.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2">
                  <Link2 size={15} className="shrink-0 text-muted" />
                  <div className="min-w-0 flex-1 text-sm">
                    <span className="font-medium">{ROLE_LABEL[l.role]}</span>
                    <span className="text-muted">
                      {l.hasPassword && (
                        <>
                          {" "}
                          · <Lock size={11} className="inline" /> password
                        </>
                      )}
                      {l.expiresAt && ` · expires ${new Date(l.expiresAt).toLocaleString()}`}
                    </span>
                  </div>
                  <Button size="sm" onClick={() => copy(l.token)}>
                    <Copy size={13} /> Copy
                  </Button>
                  {canManage && (
                    <IconButton label="Delete link" onClick={() => run(() => api(`/links/${l.id}`, { method: "DELETE" }))}>
                      <Trash2 size={15} />
                    </IconButton>
                  )}
                </li>
              ))}
              {data.links.length === 0 && <li className="text-sm text-muted">No links yet.</li>}
            </ul>
            {canManage && (
              <div className="grid grid-cols-2 gap-3 rounded-md bg-surface-2 p-3 sm:grid-cols-4">
                <Field label="Role">
                  <RoleSelect value={linkRole} onChange={setLinkRole} />
                </Field>
                <Field label="Password">
                  <Input type="password" autoComplete="new-password" placeholder="Optional" value={linkPassword} onChange={(e) => setLinkPassword(e.target.value)} />
                </Field>
                <Field label="Expires">
                  <Input type="datetime-local" value={linkExpiry} onChange={(e) => setLinkExpiry(e.target.value)} />
                </Field>
                <div className="flex items-end">
                  <Button variant="primary" onClick={createLink} disabled={busy} className="w-full">
                    Create link
                  </Button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </Dialog>
  );
}
