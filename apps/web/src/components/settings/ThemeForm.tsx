"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  THEME_FONTS, THEME_PRESETS, THEME_SIZES, cleanTheme, contrastRatio, isDarkColor, themeCss, type ThemeFont, type ThemeSize, type UserTheme,
} from "@gleamsuite/core";
import { Button, Field, Select, cn, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";

/** Shows a theme straight away by rewriting the style element the layout rendered. */
function show(theme: UserTheme | null) {
  let el = document.getElementById("user-theme");
  if (!el) {
    el = document.createElement("style");
    el.id = "user-theme";
    document.head.appendChild(el);
  }
  el.textContent = themeCss(theme);
}

const BLANK: UserTheme = { preset: "default" };

/**
 * `workspace` is the look an admin chose for everyone: what a person sees until they pick their own, and all
 * they see when it is `locked`.
 */
export function ThemeForm({ initial, workspace, locked }: { initial: UserTheme | null; workspace: UserTheme | null; locked: boolean }) {
  const toast = useToast();
  const router = useRouter();
  const [theme, setTheme] = React.useState<UserTheme>(initial ?? workspace ?? BLANK);
  const [saved, setSaved] = React.useState<UserTheme | null>(initial);
  const [busy, setBusy] = React.useState(false);
  const [dark, setDark] = React.useState(false);

  React.useEffect(() => {
    const root = document.documentElement;
    const read = () => setDark(root.classList.contains("dark"));
    read();
    const watch = new MutationObserver(read);
    watch.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => watch.disconnect();
  }, []);

  // Leaving without saving puts the saved look back.
  const savedRef = React.useRef(saved);
  savedRef.current = saved;
  React.useEffect(() => () => show(savedRef.current ?? workspace), [workspace]);

  const change = (patch: Partial<UserTheme>) => {
    const next = { ...theme, ...patch };
    setTheme(next);
    show(next);
  };

  const preset = THEME_PRESETS.find((p) => p.id === theme.preset) ?? THEME_PRESETS[0]!;
  const base = theme.custom ?? (dark ? preset.dark : preset.light);
  const accent = theme.accent ?? (theme.custom ? (isDarkColor(theme.custom.bg) ? preset.dark.accent : preset.light.accent) : dark ? preset.dark.accent : preset.light.accent);
  const textContrast = contrastRatio(base.text, base.bg);
  const accentContrast = contrastRatio(accent, base.bg);
  const hard = textContrast < 4.5;
  const changed = JSON.stringify(cleanTheme(theme)) !== JSON.stringify(saved ?? cleanTheme(workspace));

  const save = async (next: UserTheme | null) => {
    setBusy(true);
    try {
      const clean = cleanTheme(next);
      await api("/auth/me", { method: "PATCH", body: { theme: clean } });
      setSaved(clean);
      setTheme(clean ?? workspace ?? BLANK);
      show(clean ?? workspace);
      router.refresh();
      toast(clean ? "Appearance saved" : "Back to the default look");
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const colour = (label: string, value: string, onChange: (v: string) => void) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent" />
      {label}
    </label>
  );

  if (locked) {
    return <p className="text-sm text-muted">The look of this workspace is set by its admin for everyone, so there is nothing to choose here.</p>;
  }

  return (
    <div className="space-y-8">
      <p className="text-sm text-muted">
        These choices change the look of the app for you only, on every device you sign in on. Icons, and the content of documents, sheets and slides,
        stay as they are. Light or dark is chosen from the menu under your initials.
      </p>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Colours</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {THEME_PRESETS.map((p) => {
            const look = dark ? p.dark : p.light;
            const on = theme.preset === p.id && !theme.custom;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                onClick={() => change({ preset: p.id, custom: undefined, accent: undefined })}
                className={cn("rounded-lg border p-2 text-left text-sm", on ? "border-accent ring-2 ring-accent" : "border-border")}
              >
                <span className="mb-2 flex h-12 items-end gap-1 rounded-md border p-1.5" style={{ background: look.bg, borderColor: look.text + "33" }}>
                  <span className="h-full flex-1 rounded-sm" style={{ background: look.surface }} />
                  <span className="h-4 w-8 rounded-sm" style={{ background: look.accent }} />
                </span>
                {p.name}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {colour("Accent colour", accent, (v) => change({ accent: v }))}
          {theme.accent && (
            <Button variant="ghost" onClick={() => change({ accent: undefined })}>
              Use the preset&apos;s accent
            </Button>
          )}
        </div>
        {accentContrast < 3 && <p className="text-sm text-danger">This accent is hard to see on the background. Buttons and links may be difficult to find.</p>}
      </section>

      <details className="rounded-lg border border-border p-4" open={!!theme.custom}>
        <summary className="cursor-pointer text-sm font-medium">Advanced: your own colours</summary>
        <div className="mt-4 space-y-3">
          <p className="text-sm text-muted">Pick a background, a panel colour and a text colour. Borders and secondary text are worked out from them. Own colours apply in both light and dark mode.</p>
          <div className="flex flex-wrap gap-5">
            {colour("Background", base.bg, (v) => change({ custom: { bg: v, surface: base.surface, text: base.text } }))}
            {colour("Panels", base.surface, (v) => change({ custom: { bg: base.bg, surface: v, text: base.text } }))}
            {colour("Text", base.text, (v) => change({ custom: { bg: base.bg, surface: base.surface, text: v } }))}
          </div>
          {theme.custom && (
            <Button variant="ghost" onClick={() => change({ custom: undefined })}>
              Remove own colours
            </Button>
          )}
        </div>
      </details>

      {hard && (
        // Fixed colours, so this stays readable whatever was picked above.
        <div className="rounded-lg border-2 p-4 text-sm" style={{ background: "#ffffff", color: "#1d1c19", borderColor: "#b3261e" }} role="alert">
          <p className="font-medium">The text is hard to read on this background (contrast {textContrast.toFixed(1)} to 1; 4.5 or more reads comfortably).</p>
          <button
            type="button"
            className="mt-2 rounded-md px-3 py-1.5 font-medium"
            style={{ background: "#23665a", color: "#ffffff" }}
            onClick={() => change({ custom: undefined })}
          >
            Remove own colours
          </button>
        </div>
      )}

      <section className="grid gap-4 sm:grid-cols-2">
        <Field label="Interface font" hint="Menus, buttons and lists. Documents keep their own fonts.">
          <Select className="w-full" value={theme.font ?? "system"} onChange={(e) => change({ font: e.target.value as ThemeFont })}>
            {THEME_FONTS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Interface text size">
          <Select className="w-full" value={theme.size ?? "normal"} onChange={(e) => change({ size: e.target.value as ThemeSize })}>
            {THEME_SIZES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
      </section>

      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy || !changed} onClick={() => save(theme)}>
          Save
        </Button>
        <Button disabled={busy || (!saved && !changed)} onClick={() => save(null)}>
          {workspace ? "Use the workspace look" : "Reset to default"}
        </Button>
      </div>
    </div>
  );
}
