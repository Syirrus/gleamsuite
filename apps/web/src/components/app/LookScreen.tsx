"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { SQUISHES, TEXT_EFFECTS, THEME_FONTS, THEME_PRESETS, THEME_SIZES, VOICE_SHAPES, cleanTheme, type TextEffect, type UserTheme } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { StreamedMarkdown } from "@/components/editor/StreamedMarkdown";
import { EFFECTS, SAMPLE } from "@/components/settings/AnswerEffectForm";
import { SQUISH_NAMES, SquishSample } from "@/components/settings/SquishSample";
import { SHAPES, VoiceSample } from "@/components/settings/VoiceSample";
import { api, errorMessage } from "@/lib/api";
import { useVoice } from "@/lib/dictation";
import { useLessMotion, useSquish, useTextEffect, useVoiceShape } from "@/lib/textEffect";
import { showTheme, useTheme, type Theme } from "@/lib/theme";
import { useApp } from "./context";
import { ScreenBar } from "./parts";

const MODES: { id: Theme; label: string }[] = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "system", label: "Automatic" },
];

function Sample({ effect }: { effect: TextEffect }) {
  const [writing, setWriting] = React.useState(true);
  React.useEffect(() => {
    const t = setTimeout(() => setWriting(false), 60);
    return () => clearTimeout(t);
  }, []);
  return <StreamedMarkdown lively effect={effect} text={SAMPLE} streaming={writing} className="gs-answer app-said text-text" />;
}

/** The same choices as in the web version, for all of the person's devices. Each takes effect with the tap. */
export function LookScreen() {
  const { user, branding } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [mode, setMode] = useTheme();
  const [theme, setTheme] = React.useState<UserTheme>(user.theme ?? branding.theme ?? { preset: "default" });
  const [effect, setEffect] = useTextEffect();
  const [round, setRound] = React.useState(0);
  const [shape, setShape] = useVoiceShape();
  const [squish, setSquish] = useSquish();
  const [again, setAgain] = React.useState(0);
  const { voice } = useVoice();
  const calm = useLessMotion();
  const [dark, setDark] = React.useState(false);
  React.useEffect(() => setDark(document.documentElement.classList.contains("dark")), [mode, theme]);
  const line = React.useRef<Promise<unknown>>(Promise.resolve());
  const change = (part: Partial<UserTheme>) => {
    const before = theme;
    const next = { ...theme, ...part };
    setTheme(next);
    showTheme(next);
    // One after another, so the last tap is what is kept.
    line.current = line.current
      .then(() => api("/auth/me", { method: "PATCH", body: { theme: cleanTheme(next) } }))
      .then(() => router.refresh())
      .catch((err) => {
        setTheme(before);
        showTheme(before);
        toast(`Not saved: ${errorMessage(err)}`, "error");
      });
  };
  return (
    <>
      <ScreenBar big="Appearance" />
      <div className="app-scroll pb-10">
        <h1 className="app-big">Appearance</h1>
        {branding.themeLocked ? (
          <p className="app-hint px-[22px]">Colours, font and text size are set by the admin for everyone here.</p>
        ) : (
          <>
            <div className="app-seg" role="radiogroup" aria-label="Light or dark">
              {MODES.map((m) => (
                <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} onClick={() => setMode(m.id)}>
                  {m.label}
                </button>
              ))}
            </div>
            <h2 className="app-sec">Colours</h2>
            <div className="app-pals" role="radiogroup" aria-label="Colours">
              {theme.custom && (
                <button type="button" role="radio" aria-checked>
                  <i style={{ background: theme.custom.bg, "--look-surface": theme.custom.surface, "--look-accent": theme.accent ?? "var(--accent)" } as React.CSSProperties} />
                  Your own
                </button>
              )}
              {THEME_PRESETS.map((p) => {
                const look = dark ? p.dark : p.light;
                return (
                  <button key={p.id} type="button" role="radio" aria-checked={theme.preset === p.id && !theme.custom} onClick={() => change({ preset: p.id, custom: undefined, accent: undefined })}>
                    <i style={{ background: look.bg, "--look-surface": look.surface, "--look-accent": look.accent } as React.CSSProperties} />
                    {p.name}
                  </button>
                );
              })}
            </div>
            <h2 className="app-sec">Font</h2>
            <div className="app-more px-[22px]" role="radiogroup" aria-label="Font">
              {THEME_FONTS.map((f) => (
                <button key={f.id} type="button" role="radio" aria-checked={(theme.font ?? "system") === f.id} className="app-chip" style={{ fontFamily: f.stack }} onClick={() => change({ font: f.id })}>
                  {f.name}
                </button>
              ))}
            </div>
            <h2 className="app-sec">Text size</h2>
            <div className="app-seg" role="radiogroup" aria-label="Text size">
              {THEME_SIZES.map((s) => (
                <button key={s.id} type="button" role="radio" aria-checked={(theme.size ?? "normal") === s.id} onClick={() => change({ size: s.id })}>
                  {s.name}
                </button>
              ))}
            </div>
          </>
        )}
        <h2 className="app-sec">Text effect</h2>
        <div className="app-more px-[22px]" role="radiogroup" aria-label="Text effect">
          {TEXT_EFFECTS.map((e) => (
            <button key={e} type="button" role="radio" aria-checked={effect === e} className="app-chip" onClick={() => (setEffect(e), setRound((n) => n + 1))}>
              {EFFECTS[e].name}
            </button>
          ))}
        </div>
        <div className="app-try" aria-hidden>
          {/* As tall as the whole sample from the start, so nothing below it moves. */}
          <div className="invisible">
            <StreamedMarkdown text={SAMPLE} streaming={false} className="gs-answer app-said" />
          </div>
          <Sample key={`${effect}-${round}`} effect={effect} />
        </div>
        {calm && <p className="app-hint px-[22px] pt-3">This phone is set to show less motion, so answers simply appear.</p>}
        <h2 className="app-sec">Compacting</h2>
        <div className="app-seg" role="radiogroup" aria-label="How a long chat is compacted">
          {SQUISHES.map((s) => (
            <button key={s} type="button" role="radio" aria-checked={squish === s} onClick={() => (setSquish(s), setAgain((n) => n + 1))}>
              {SQUISH_NAMES[s]}
            </button>
          ))}
        </div>
        <div className="mt-3 px-4">
          <SquishSample round={again} look="app" className="app-box" />
        </div>
        <p className="app-hint px-[22px] pt-3">When a chat gets too long for the model, what it reads again is made shorter. The chat you see stays complete.</p>
        {voice && (
          <>
            <h2 className="app-sec">Voice</h2>
            <div className="app-seg" role="radiogroup" aria-label="How your voice looks while you speak">
              {VOICE_SHAPES.map((s) => (
                <button key={s} type="button" role="radio" aria-checked={shape === s} onClick={() => setShape(s)}>
                  {SHAPES[s]}
                </button>
              ))}
            </div>
            <div className="app-try">
              <VoiceSample shape={shape} />
            </div>
          </>
        )}
      </div>
    </>
  );
}
