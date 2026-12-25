"use client";
import * as React from "react";
import { Check } from "lucide-react";
import { SLIDE_THEMES, type MasterSlide, type SlideTheme } from "@gleamsuite/core";
import { Button, Dialog, Field, Input, Select, cn } from "@gleamsuite/ui";
import { ScaledSlide } from "./SlideView";
import { toHex6, type SlideData } from "@gleamsuite/core/slides";
import type { MediaKind } from "./SlidesToolbar";

const FONTS: { label: string; value: string }[] = [
  { label: "System sans", value: "system-ui, sans-serif" },
  { label: "Helvetica / Arial", value: "'Helvetica Neue', Arial, sans-serif" },
  { label: "Georgia", value: "Georgia, 'Times New Roman', serif" },
  { label: "Times New Roman", value: "'Times New Roman', Times, serif" },
  { label: "Verdana", value: "Verdana, Geneva, sans-serif" },
  { label: "Trebuchet", value: "'Trebuchet MS', sans-serif" },
  { label: "Courier", value: "'Courier New', Courier, monospace" },
];

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      <span className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={toHex6(value, "#000000")}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-10 shrink-0 cursor-pointer rounded-md border border-border bg-surface p-0.5"
        />
        <Input value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      </span>
    </Field>
  );
}

function FontField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const known = FONTS.some((f) => f.value === value);
  return (
    <Field label={label}>
      <Select className="w-full" value={value} onChange={(e) => onChange(e.target.value)}>
        {!known && <option value={value}>{value.split(",")[0]!.replace(/['"]/g, "")}</option>}
        {FONTS.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function MasterDialog({
  master, preview, number, onSave, onClose,
}: { master: MasterSlide; preview: SlideData | undefined; number: number; onSave: (m: MasterSlide) => void; onClose: () => void }) {
  const [draft, setDraft] = React.useState(master);
  const set = <K extends keyof MasterSlide>(key: K, value: MasterSlide[K]) => setDraft((d) => ({ ...d, [key]: value }));

  return (
    <Dialog
      open
      onClose={onClose}
      title="Edit master"
      width="max-w-2xl"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            Apply to all slides
          </Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-muted">
        The master sets the look of every slide. Elements with their own color, and slides with their own background, keep them.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-3">
          <ColorField label="Background" value={draft.background} onChange={(v) => set("background", v)} />
          <ColorField label="Title color" value={draft.titleColor} onChange={(v) => set("titleColor", v)} />
          <ColorField label="Body color" value={draft.bodyColor} onChange={(v) => set("bodyColor", v)} />
          <ColorField label="Accent" value={draft.accent} onChange={(v) => set("accent", v)} />
        </div>
        <div className="space-y-3">
          <FontField label="Title font" value={draft.titleFont} onChange={(v) => set("titleFont", v)} />
          <FontField label="Body font" value={draft.bodyFont} onChange={(v) => set("bodyFont", v)} />
          <Field label="Footer text" hint="Shown at the bottom of every slide.">
            <Input value={draft.footer} onChange={(e) => set("footer", e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={draft.showSlideNumber} onChange={(e) => set("showSlideNumber", e.target.checked)} />
            Show slide number
          </label>
          {preview && (
            <div>
              <span className="mb-1 block text-sm font-medium">Preview</span>
              <ScaledSlide width={288} className="rounded-sm ring-1 ring-border" slide={preview} master={draft} number={number} />
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export function ThemeDialog({
  themeId, preview, number, onPick, onClose,
}: { themeId: string; preview: SlideData | undefined; number: number; onPick: (theme: SlideTheme) => void; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} title="Theme" width="max-w-xl">
      <p className="mb-4 text-sm text-muted">Applying a theme replaces the master colors and fonts. Footer text is kept.</p>
      <div className="grid grid-cols-2 gap-4">
        {SLIDE_THEMES.map((theme) => {
          const active = theme.id === themeId;
          return (
            <button
              key={theme.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                onPick(theme);
                onClose();
              }}
              className={cn(
                "rounded-lg border border-border p-2 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent",
                active && "border-accent",
              )}
            >
              {preview ? (
                <ScaledSlide width={232} className="rounded-sm ring-1 ring-border" slide={preview} master={theme.master} number={number} />
              ) : (
                <span className="block h-24 rounded-sm ring-1 ring-border" style={{ background: theme.master.background }} />
              )}
              <span className="mt-2 flex items-center gap-1.5 text-sm font-medium">
                {theme.name}
                {active && <Check size={14} className="text-accent" />}
              </span>
            </button>
          );
        })}
      </div>
    </Dialog>
  );
}

const KIND_LABEL: Record<MediaKind, string> = { image: "Image", video: "Video", audio: "Audio" };

export function MediaUrlDialog({ kind, onSubmit, onClose }: { kind: MediaKind; onSubmit: (url: string) => void; onClose: () => void }) {
  const [url, setUrl] = React.useState("");
  const valid = /^https?:\/\/\S+$/i.test(url.trim());
  const submit = () => {
    if (!valid) return;
    onSubmit(url.trim());
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${KIND_LABEL[kind]} from URL`}
      width="max-w-md"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} onClick={submit}>
            Insert
          </Button>
        </>
      }
    >
      <Field
        label="Address"
        hint={kind === "image" ? "A direct link to an image file." : `A direct link to a ${kind} file the browser can play, such as ${kind === "video" ? "MP4 or WebM" : "MP3 or OGG"}.`}
      >
        <Input
          autoFocus
          type="url"
          placeholder="https://"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
        />
      </Field>
    </Dialog>
  );
}
