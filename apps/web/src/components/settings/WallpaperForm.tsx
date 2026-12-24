"use client";
import * as React from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { WALLPAPER_BLUR_MAX, WALLPAPER_PRESETS, WALLPAPER_SHADE_MAX, cleanWallpaper, wallpaperColor, type Wallpaper } from "@gleamsuite/core";
import { Button, cn, useToast } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { PRESET_BACKGROUNDS, WALLPAPER_CHANGED, removeWallpaperPhoto, saveWallpaper, storedPictureAccent, uploadWallpaper } from "@/lib/wallpaper";
import { WallpaperLayer, allowTilt } from "@/components/shell/Wallpaper";

/** The preview is drawn at about a quarter of a laptop screen, so its blur is scaled to match. */
const PREVIEW_SCALE = 0.32;

/** A small model of My Drive over the wallpaper: glass bars and a few cards, as they will look. */
function Preview({ wall }: { wall: Wallpaper }) {
  const none = wall.kind === "none";
  return (
    <div className={cn("relative aspect-[16/10] w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-bg shadow-sm", !none && "gs-wall")}>
      {!none && <WallpaperLayer wall={wall} contained scale={PREVIEW_SCALE} />}
      <div className="absolute inset-0 flex flex-col" aria-hidden>
        <div className="gs-glass flex h-[11%] items-center gap-2 border-b border-border bg-surface px-3">
          <span className="size-3 rounded-[4px] bg-accent" />
          <span className="h-[38%] w-2/5 rounded-full bg-surface-2" />
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="gs-glass w-[22%] space-y-2 border-r border-border bg-surface p-3">
            {[70, 55, 62, 48].map((w, i) => (
              <span key={i} className={cn("block h-2 rounded-full", i === 0 ? "bg-accent/50" : "bg-text/15")} style={{ width: `${w}%` }} />
            ))}
          </div>
          <div className="grid flex-1 grid-cols-3 content-start gap-2.5 p-3.5">
            <span className="col-span-3 mb-1 h-2.5 w-1/4 rounded-full bg-text/40" />
            {Array.from({ length: 6 }, (_, i) => (
              <span key={i} className="gs-tile flex aspect-[4/3] flex-col justify-end rounded-lg border border-border bg-surface p-1.5">
                <span className="h-1.5 w-3/5 rounded-full bg-text/25" />
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Choosing the wallpaper behind My Drive and Re:Search, its softness and its depth. */
export function WallpaperForm({ initial, locked = false }: { initial: Wallpaper | undefined; /** An admin fixed the look for everyone. */ locked?: boolean }) {
  const toast = useToast();
  const [wall, setWall] = React.useState<Wallpaper>(() => cleanWallpaper(initial));
  const [busy, setBusy] = React.useState(false);
  const file = React.useRef<HTMLInputElement>(null);

  // A change made elsewhere, such as by the assistant, shows here too.
  React.useEffect(() => {
    const onChange = (e: Event) => setWall(cleanWallpaper((e as CustomEvent<Wallpaper>).detail));
    window.addEventListener(WALLPAPER_CHANGED, onChange);
    return () => window.removeEventListener(WALLPAPER_CHANGED, onChange);
  }, []);

  // Sliders show their effect at once and save when they come to rest.
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const store = (next: Wallpaper, wait = 0) => {
    setWall(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      saveWallpaper(next).catch((err) => toast(errorMessage(err), "error"));
    }, wait);
  };
  React.useEffect(() => () => clearTimeout(timer.current), []);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      setWall(await uploadWallpaper(f));
      toast("Wallpaper set");
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };

  const choice = (key: string, on: boolean, label: string, onClick: () => void, swatch: React.ReactNode) => (
    <button
      key={key}
      type="button"
      aria-pressed={on}
      disabled={busy}
      onClick={onClick}
      className={cn("group flex flex-col items-center gap-1.5 text-xs transition-colors", on ? "text-text" : "text-muted hover:text-text")}
    >
      <span
        className={cn(
          "relative flex size-14 items-center justify-center overflow-hidden rounded-xl border transition duration-200 group-hover:-translate-y-0.5",
          on ? "border-accent ring-2 ring-accent ring-offset-2 ring-offset-bg" : "border-border",
        )}
      >
        {swatch}
      </span>
      {label}
    </button>
  );

  const slider = (label: string, value: number, max: number, unit: string, onChange: (v: number) => void, hint: string) => (
    <label className="block space-y-1.5 text-sm">
      <span className="flex items-baseline justify-between gap-2">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-xs text-muted">
          {value}
          {unit}
        </span>
      </span>
      <input type="range" min={0} max={max} value={value} disabled={wall.kind === "none"} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-accent disabled:opacity-40" />
      <span className="block text-xs text-muted">{hint}</span>
    </label>
  );

  return (
    <section className="space-y-5 border-t border-border pt-8" aria-labelledby="wallpaper-heading">
      <div>
        <h2 id="wallpaper-heading" className="text-sm font-medium">
          Wallpaper
        </h2>
        <p className="mt-1 text-sm text-muted">A picture behind My Drive and Re:Search, softened so it never gets in the way. Only you see it, on every device you sign in on.</p>
      </div>

      <Preview wall={wall} />

      <div className="flex flex-wrap gap-3">
        {choice("none", wall.kind === "none", "None", () => store({ ...wall, kind: "none" }), <span className="h-px w-8 rotate-45 bg-muted" />)}
        {WALLPAPER_PRESETS.map((p) =>
          choice(p.id, wall.kind === "preset" && wall.preset === p.id, p.name, () => store({ ...wall, kind: "preset", preset: p.id }), (
            <span className="absolute inset-0 scale-125 blur-[3px]" style={{ background: PRESET_BACKGROUNDS[p.id] }} />
          )),
        )}
        {wall.photo &&
          choice("photo", wall.kind === "photo", "Your picture", () => store({ ...wall, kind: "photo" }), (
            <span className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url("/api/wallpapers/${wall.photo}")` }} />
          ))}
        {choice("upload", false, wall.photo ? "Replace" : "Your picture", () => file.current?.click(), <ImagePlus size={20} className="text-muted group-hover:text-accent" />)}
        <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
      </div>

      <div className="grid max-w-xl gap-5 sm:grid-cols-2">
        {slider("Blur", wall.blur, WALLPAPER_BLUR_MAX, " px", (blur) => store({ ...wall, blur }, 450), "Softer pictures keep text easy to read.")}
        {slider("Shade", wall.shade, WALLPAPER_SHADE_MAX, "%", (shade) => store({ ...wall, shade }, 450), "How much of the background colour lies over it.")}
      </div>

      <label className="flex max-w-xl cursor-pointer items-start gap-2.5 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 accent-accent"
          checked={wall.depth}
          disabled={wall.kind === "none"}
          onChange={async (e) => {
            const on = e.target.checked;
            // On iPhone and iPad, tilting needs the person's permission, asked for on this tap.
            if (on) await allowTilt();
            store({ ...wall, depth: on });
          }}
        />
        <span>
          <span className="font-medium">Depth</span>
          <span className="block text-xs text-muted">The picture sits a little behind the page: it drifts gently as you scroll, and on a phone or tablet it moves as you tilt it. Off when your device asks for less motion.</span>
        </span>
      </label>

      <label className={cn("flex max-w-xl items-start gap-2.5 text-sm", locked || wall.kind === "none" ? "cursor-default" : "cursor-pointer")}>
        <input
          type="checkbox"
          className="mt-0.5 accent-accent"
          checked={wall.matchAccent && !locked}
          disabled={wall.kind === "none" || locked || busy}
          onChange={async (e) => {
            const on = e.target.checked;
            let next: Wallpaper = { ...wall, matchAccent: on };
            // A picture uploaded before colours were picked gets its colour now, from the copy already stored.
            if (on && next.kind === "photo" && !next.photoAccent && next.photo) {
              setBusy(true);
              const accent = await storedPictureAccent(`/api/wallpapers/${next.photo}`).catch(() => null);
              setBusy(false);
              if (!accent) return toast("This picture has too little colour to match", "error");
              next = { ...next, photoAccent: accent };
            }
            store(next);
          }}
        />
        <span>
          <span className="flex items-center gap-2 font-medium">
            Match accent to the picture
            {wallpaperColor(wall) && <span className="size-3 rounded-full ring-1 ring-border" style={{ background: wallpaperColor(wall)! }} aria-hidden />}
          </span>
          <span className="block text-xs text-muted">
            {locked
              ? "Your workspace's look is set by an admin, so its accent stays."
              : "Buttons, links and selection take the wallpaper's colour, made darker or lighter so they stay easy to read. Your theme's own accent comes back when this is off."}
          </span>
        </span>
      </label>

      {wall.photo && (
        <Button
          variant="ghost"
          disabled={busy}
          className="-ml-2 text-muted hover:text-text"
          onClick={async () => {
            setBusy(true);
            try {
              setWall(await removeWallpaperPhoto());
              toast("Picture removed");
            } catch (err) {
              toast(errorMessage(err), "error");
            } finally {
              setBusy(false);
            }
          }}
        >
          <Trash2 size={14} /> Remove your picture
        </Button>
      )}
    </section>
  );
}
