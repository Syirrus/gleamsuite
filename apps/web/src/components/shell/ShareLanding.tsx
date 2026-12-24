"use client";
import * as React from "react";
import Link from "next/link";
import { fileHref, type FileKind } from "@gleamsuite/core";
import { Button, Field, Input, Spinner } from "@gleamsuite/ui";
import { api, ApiError, errorMessage } from "@/lib/api";

/** Landing page for a share link: unlocks it (asking for a password if needed) and opens the file. */
export function ShareLanding({ token }: { token: string }) {
  const [state, setState] = React.useState<"loading" | "password" | "missing" | "folder">("loading");
  const [error, setError] = React.useState<string | null>(null);
  const [folderId, setFolderId] = React.useState<string | null>(null);

  const unlock = React.useCallback(
    async (password?: string) => {
      const { file } = await api<{ file: { id: string; kind: FileKind } }>(`/links/${token}/access`, { body: { password } });
      if (file.kind === "folder") {
        setFolderId(file.id);
        setState("folder");
      } else {
        window.location.replace(file.kind === "blob" ? `/api/files/${file.id}/download?inline=1` : fileHref(file));
      }
    },
    [token],
  );

  React.useEffect(() => {
    (async () => {
      try {
        const info = await api<{ needsPassword: boolean }>(`/links/${token}`);
        if (info.needsPassword) setState("password");
        else await unlock();
      } catch {
        setState("missing");
      }
    })();
  }, [token, unlock]);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    try {
      await unlock(String(new FormData(e.currentTarget).get("password") ?? ""));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? "This link no longer works" : errorMessage(err));
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-6 text-center shadow-sm">
        {state === "loading" && <Spinner className="h-6 w-6" />}
        {state === "missing" && (
          <>
            <h1 className="text-lg font-semibold">This link does not work</h1>
            <p className="mt-2 text-sm text-muted">It may have expired or been removed by the owner.</p>
          </>
        )}
        {state === "folder" && (
          <>
            <h1 className="text-lg font-semibold">Shared folder</h1>
            <p className="mt-2 text-sm text-muted">Sign in to browse this folder. Your access from this link is remembered in this browser.</p>
            <Link href={`/drive/folders/${folderId}`} className="mt-4 inline-block text-sm font-medium text-accent hover:underline">
              Open folder
            </Link>
          </>
        )}
        {state === "password" && (
          <form method="post" onSubmit={submit} className="space-y-4 text-left">
            <h1 className="text-lg font-semibold">This file is password protected</h1>
            <Field label="Password">
              <Input name="password" type="password" required autoFocus autoComplete="off" />
            </Field>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" className="w-full">
              Open
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
