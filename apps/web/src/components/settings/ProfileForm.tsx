"use client";
import * as React from "react";
import { formatBytes, type User } from "@gleamsuite/core";
import { Button, Field, Input, ProgressBar, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";

export function ProfileForm({ user }: { user: User }) {
  const toast = useToast();
  const [name, setName] = React.useState(user.name);
  const [currentPassword, setCurrent] = React.useState("");
  const [newPassword, setNew] = React.useState("");

  const [notify, setNotify] = React.useState(user.notifyComments !== false);

  const save = async (body: Record<string, string | boolean>, done: string) => {
    try {
      await api("/auth/me", { method: "PATCH", body });
      toast(done);
      setCurrent("");
      setNew("");
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  return (
    <div className="space-y-8">
      <form method="post"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save({ name }, "Profile saved");
        }}
      >
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
        </Field>
        <Field label="Email">
          <Input value={user.email} disabled />
        </Field>
        <Button type="submit" variant="primary">
          Save
        </Button>
      </form>

      <form method="post"
        className="space-y-4 border-t border-border pt-6"
        onSubmit={(e) => {
          e.preventDefault();
          save({ currentPassword, newPassword }, "Password changed");
        }}
      >
        <h2 className="text-base font-semibold">Change password</h2>
        <Field label="Current password">
          <Input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} required />
        </Field>
        <Field label="New password" hint="At least 8 characters.">
          <Input type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={(e) => setNew(e.target.value)} required />
        </Field>
        <Button type="submit">Change password</Button>
      </form>

      <section className="space-y-2 border-t border-border pt-6">
        <h2 className="text-base font-semibold">Email</h2>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={notify}
            onChange={(e) => {
              setNotify(e.target.checked);
              void save({ notifyComments: e.target.checked }, e.target.checked ? "Comment emails are on" : "Comment emails are off");
            }}
          />
          Email me when someone mentions me in a comment or replies in my thread
        </label>
        <p className="text-sm text-muted">Sent only when your workspace has outgoing mail set up.</p>
      </section>

      <section className="space-y-2 border-t border-border pt-6">
        <h2 className="text-base font-semibold">Storage</h2>
        <ProgressBar value={user.quotaBytes ? (user.usedBytes / user.quotaBytes) * 100 : 0} />
        <p className="text-sm text-muted">
          {formatBytes(user.usedBytes)} of {formatBytes(user.quotaBytes)} used. Files in the trash count until they are deleted forever.
        </p>
      </section>
    </div>
  );
}
