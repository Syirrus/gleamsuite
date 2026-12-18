"use client";
import * as React from "react";
import { formatBytes, type User } from "@gleamsuite/core";
import { Button, Input, ProgressBar, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";

const GB = 1024 ** 3;

export function UsersTable({ initial, meId }: { initial: User[]; meId: string }) {
  const toast = useToast();
  const [users, setUsers] = React.useState(initial);
  const [draft, setDraft] = React.useState<Record<string, string>>({});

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
      <p className="text-sm text-muted">Set how much storage each person may use. New accounts start with the DEFAULT_QUOTA_BYTES value from the server environment.</p>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {users.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1 basis-48">
              <div className="truncate text-sm font-medium">
                {u.name} {u.isAdmin && <span className="ml-1 rounded bg-accent/15 px-1.5 py-0.5 text-xs font-medium text-accent">Admin</span>}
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
            {u.id !== meId && (
              <Button size="sm" variant="ghost" onClick={() => patch(u.id, { isAdmin: !u.isAdmin }, u.isAdmin ? "Admin role removed" : "Made admin")}>
                {u.isAdmin ? "Remove admin" : "Make admin"}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
