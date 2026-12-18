"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import type { Branding } from "@gleamsuite/core";
import { Button, Field, Input, WorkspaceLogo, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { AdminOnly } from "./SettingsNav";

const ACCEPT = "image/svg+xml,image/png,image/jpeg";
const MAX_BYTES = 1024 * 1024;

function LogoSlot({
  variant, url, disabled, onChange,
}: { variant: "light" | "dark"; url: string | null; disabled: boolean; onChange: (b: Branding) => void }) {
  const toast = useToast();
  const input = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);

  const upload = async (file: File) => {
    if (!ACCEPT.split(",").includes(file.type)) return toast("Upload an SVG, PNG or JPG image", "error");
    if (file.size > MAX_BYTES) return toast("The logo must be 1 MB or smaller", "error");
    setBusy(true);
    try {
      onChange(await api<Branding>(`/settings/branding/logo?variant=${variant}`, { method: "POST", body: file, headers: { "content-type": file.type } }));
      toast("Logo updated");
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    try {
      onChange(await api<Branding>(`/settings/branding/logo?variant=${variant}`, { method: "DELETE" }));
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  return (
    <div className="flex-1">
      <h3 className="mb-2 text-sm font-medium">{variant === "light" ? "Logo" : "Dark mode logo (optional)"}</h3>
      <div
        className="flex h-24 items-center justify-center rounded-lg border border-border"
        style={{ background: variant === "light" ? "#ffffff" : "#1b1b19" }}
      >
        {url ? (
          <img src={url} alt={`Current ${variant} logo`} className="max-h-14 max-w-[70%] object-contain" />
        ) : (
          <span className="text-xs" style={{ color: variant === "light" ? "#6a665d" : "#a29e93" }}>
            {variant === "light" ? "Using the built-in mark" : "Uses the main logo"}
          </span>
        )}
      </div>
      {!disabled && (
        <div className="mt-2 flex gap-2">
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) upload(file);
              e.target.value = "";
            }}
          />
          <Button size="sm" onClick={() => input.current?.click()} disabled={busy}>
            {url ? "Replace" : "Upload"}
          </Button>
          {url && (
            <Button size="sm" variant="ghost" onClick={remove}>
              Remove
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function BrandingForm({ initial, isAdmin }: { initial: Branding; isAdmin: boolean }) {
  const toast = useToast();
  const router = useRouter();
  const [branding, setBranding] = React.useState(initial);
  const [name, setName] = React.useState(initial.workspaceName);

  // The header is rendered on the server, so refresh it after each change.
  const update = (b: Branding) => {
    setBranding(b);
    router.refresh();
  };

  const saveName = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      update(await api<Branding>("/settings/branding", { method: "PUT", body: { workspaceName: name } }));
      toast("Workspace name saved");
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  return (
    <div className="space-y-8">
      {!isAdmin && <AdminOnly />}
      <form onSubmit={saveName} className="space-y-4">
        <Field label="Workspace name" hint="Shown next to the logo and in browser tab titles.">
          <Input value={name} onChange={(e) => setName(e.target.value)} disabled={!isAdmin} required maxLength={60} />
        </Field>
        {isAdmin && (
          <Button type="submit" variant="primary">
            Save
          </Button>
        )}
      </form>

      <section className="space-y-3 border-t border-border pt-6">
        <div>
          <h2 className="text-base font-semibold">Header logo</h2>
          <p className="text-sm text-muted">SVG, PNG or JPG, up to 1 MB. A wide logo with a transparent background works best. Add a second version if the main logo is hard to read on dark backgrounds.</p>
        </div>
        <div className="flex flex-col gap-4 sm:flex-row">
          <LogoSlot variant="light" url={branding.logoUrl} disabled={!isAdmin} onChange={update} />
          <LogoSlot variant="dark" url={branding.logoDarkUrl} disabled={!isAdmin} onChange={update} />
        </div>
      </section>

      <section className="space-y-3 border-t border-border pt-6">
        <h2 className="text-base font-semibold">Preview</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex items-center gap-2.5 rounded-lg border border-border p-4" style={{ background: "#ffffff", color: "#1d1c19" }}>
            <WorkspaceLogo name={branding.workspaceName} logoUrl={branding.logoUrl} showName={false} />
            <span className="text-[15px] font-semibold">{branding.workspaceName}</span>
          </div>
          <div className="flex items-center gap-2.5 rounded-lg border border-border p-4" style={{ background: "#1b1b19", color: "#ebe8e1" }}>
            <WorkspaceLogo name={branding.workspaceName} logoUrl={branding.logoDarkUrl || branding.logoUrl} showName={false} />
            <span className="text-[15px] font-semibold">{branding.workspaceName}</span>
          </div>
        </div>
      </section>
    </div>
  );
}
