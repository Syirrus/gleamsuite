"use client";
import * as React from "react";
import Link from "next/link";
import { Button, Field, Input } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";

/** Without a token: asks for the account's email and sends a reset link. With one: sets a new password. */
export function ResetForm({ token }: { token?: string }) {
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      if (token !== undefined) await api("/auth/reset", { body: { token, password: String(form.get("password") ?? "") } });
      else await api("/auth/forgot", { body: { email: String(form.get("email") ?? "") } });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const back = (
    <Link href="/login" className="font-medium text-accent hover:underline">
      Back to sign in
    </Link>
  );

  if (done) {
    return (
      <div className="space-y-3 text-sm">
        <h1 className="text-lg font-semibold">{token !== undefined ? "Password changed" : "Check your email"}</h1>
        <p className="text-muted">
          {token !== undefined
            ? "You can sign in with your new password now. Other devices were signed out, and passkeys were removed: add them again in Settings if you use them."
            : "If an account uses that address, a link to choose a new password is on its way. It works for one hour."}
        </p>
        {back}
      </div>
    );
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">{token !== undefined ? "Choose a new password" : "Reset your password"}</h1>
        {token === undefined && <p className="mt-1 text-sm text-muted">Enter the email of your account and we will send you a link.</p>}
      </div>
      {token !== undefined ? (
        <Field label="New password" hint="At least 8 characters.">
          <Input name="password" type="password" required minLength={8} autoComplete="new-password" autoFocus />
        </Field>
      ) : (
        <Field label="Email">
          <Input name="email" type="email" required autoComplete="email" autoFocus />
        </Field>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" variant="primary" disabled={busy || (token !== undefined && !token)} className="w-full">
        {token !== undefined ? "Save new password" : "Send reset link"}
      </Button>
      <p className="text-center text-sm">{back}</p>
    </form>
  );
}
