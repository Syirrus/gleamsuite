"use client";
import * as React from "react";
import Link from "next/link";
import { Button, Field, Input } from "@gleamsuite/ui";
import { isInstalled } from "@/components/app/install";
import { api, errorMessage } from "@/lib/api";
import { OtherWays } from "./OtherWays";

/** Only same-site paths are allowed as a post-login destination. */
const safeNext = (next: string | undefined) => (next && /^\/[A-Za-z0-9_-][^\\\s]*$/.test(next) ? next : "/drive");

export function AuthForm({ mode, next, signupOpen, firstUser, mail, setupCode, passkeys }: { mode: "login" | "register"; next?: string; signupOpen: boolean; firstUser: boolean; mail?: boolean; setupCode?: boolean; /** The address that passkeys belong to. */ passkeys?: string }) {
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const target = safeNext(next);
  const query = target !== "/drive" ? `?next=${encodeURIComponent(target)}` : "";

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api(`/auth/${mode}`, { body: { ...Object.fromEntries(form), ...(mode === "login" ? { app: isInstalled() } : {}) } });
      window.location.href = target;
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  if (mode === "register" && !signupOpen) {
    return (
      <div className="space-y-3 text-sm">
        <h1 className="text-lg font-semibold">Sign-ups are closed</h1>
        <p className="text-muted">Ask a workspace admin for an account.</p>
        <Link href={`/login${query}`} className="font-medium text-accent hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    // "post" matters when the page's code has not loaded: the browser then sends the form itself, and would put the password into the address.
    <form method="post" onSubmit={submit} className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">{mode === "login" ? "Sign in" : firstUser ? "Set up your workspace" : "Create your account"}</h1>
        {mode === "register" && firstUser && <p className="mt-1 text-sm text-muted">The first account becomes the workspace admin.</p>}
      </div>
      {mode === "register" && (
        <Field label="Name">
          <Input name="name" required autoComplete="name" maxLength={80} />
        </Field>
      )}
      <Field label="Email">
        <Input name="email" type="email" required autoComplete={mode === "login" ? "username webauthn" : "email"} />
      </Field>
      <Field label="Password" hint={mode === "register" ? "At least 8 characters." : undefined}>
        <Input name="password" type="password" required minLength={mode === "register" ? 8 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} />
      </Field>
      {mode === "register" && firstUser && setupCode && (
        <Field label="Setup code" hint="The SETUP_CODE value from this server's settings (.env).">
          <Input name="setupCode" required autoComplete="off" />
        </Field>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" variant="primary" disabled={busy} className="w-full">
        {mode === "login" ? "Sign in" : "Create account"}
      </Button>
      {mode === "login" && <OtherWays origin={passkeys} onIn={() => (window.location.href = target)} />}
      {mode === "login" && mail && (
        <p className="text-center text-sm">
          <Link href="/forgot" className="font-medium text-accent hover:underline">
            Forgot your password?
          </Link>
        </p>
      )}
      <p className="text-center text-sm text-muted">
        {mode === "login" ? (
          signupOpen && (
            <>
              New here?{" "}
              <Link href={`/register${query}`} className="font-medium text-accent hover:underline">
                Create an account
              </Link>
            </>
          )
        ) : (
          <>
            Already have an account?{" "}
            <Link href={`/login${query}`} className="font-medium text-accent hover:underline">
              Sign in
            </Link>
          </>
        )}
      </p>
    </form>
  );
}
