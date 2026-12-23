"use client";

import * as React from "react";
import { ExternalLink, Play, X } from "lucide-react";
import { videoKey, videoPlayer, type WebMedia } from "@gleamsuite/core";
import { cn } from "@gleamsuite/ui";
import { site } from "./WebMediaView";

/*
 * Videos found for an answer. Until one is played, the browser talks to no video site: the pictures come through the
 * workspace's own server. YouTube and Vimeo play right here; any other video opens on its own site.
 */

/** One video plays at a time, wherever on the page it is. */
let playing: string | null = null;
const listeners = new Set<() => void>();
const setPlaying = (id: string | null) => {
  playing = id;
  listeners.forEach((l) => l());
};
const listen = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Whether a video is playing: the page then does not scroll by itself. */
export const videoPlaying = () => playing !== null;

/** Whether this video plays, and ways to start and stop it. The button that starts it gets the focus back at the end. */
function usePlaying() {
  const id = React.useId();
  const button = React.useRef<HTMLButtonElement>(null);
  const on = React.useSyncExternalStore(listen, () => playing === id, () => false);
  React.useEffect(
    () => () => {
      if (playing === id) setPlaying(null);
    },
    [id],
  );
  const start = () => setPlaying(id);
  const stop = () => {
    setPlaying(null);
    requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  };
  return { on, start, stop, button };
}

const NAMES: Record<string, string> = { "youtube.com": "YouTube", "youtu.be": "YouTube", "m.youtube.com": "YouTube", "vimeo.com": "Vimeo", "dailymotion.com": "Dailymotion" };
const siteName = (page: string) => NAMES[site(page)] ?? site(page);

/** The larger picture when there is one, then the small one, then none: a missing picture never costs the video. */
function Poster({ video, large }: { video: WebMedia; large?: boolean }) {
  const [failed, setFailed] = React.useState(0);
  const src = [large && video.full, video.thumb].filter(Boolean)[failed];
  return (
    <>
      {src && <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed((n) => n + 1)} className="size-full object-cover transition duration-500 group-hover:scale-[1.04]" />}
      <span className="absolute inset-0 flex items-center justify-center">
        <span className={cn("flex items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition group-hover:scale-110 group-hover:bg-accent group-hover:text-accent-fg", large ? "size-14" : "size-8")}>
          <Play size={large ? 24 : 14} className="translate-x-px fill-current" />
        </span>
      </span>
      {video.length && (
        <span className={cn("absolute rounded bg-black/70 font-medium tabular-nums text-white", large ? "bottom-2 right-2 px-1.5 py-0.5 text-xs" : "bottom-1 right-1 px-1 text-[10px]")}>{video.length}</span>
      )}
    </>
  );
}

function Player({ src, title }: { src: string; title: string }) {
  const frame = React.useRef<HTMLIFrameElement>(null);
  React.useEffect(() => {
    // The player takes over the focus of the button it replaces, so its own keys work, and comes into view as a whole.
    frame.current?.focus({ preventScroll: true });
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    frame.current?.closest("[data-video]")?.scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
  }, []);
  return (
    <iframe
      ref={frame}
      src={src}
      title={title}
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      allowFullScreen
      sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
      // YouTube refuses to play for a page that does not say which site it is.
      referrerPolicy="strict-origin-when-cross-origin"
      className="absolute inset-0 size-full border-0 bg-black"
    />
  );
}

function OpenOnSite({ video, className }: { video: WebMedia; className?: string }) {
  return (
    <a href={video.page} target="_blank" rel="noreferrer noopener" className={cn("inline-flex items-center gap-1 text-muted underline-offset-2 hover:text-text hover:underline", className)}>
      Open on {siteName(video.page)} <ExternalLink size={12} className="shrink-0" />
    </a>
  );
}

function StopButton({ onStop }: { onStop: () => void }) {
  return (
    <button type="button" aria-label="Close the player" title="Close the player" onClick={onStop} className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-text">
      <X size={15} />
    </button>
  );
}

const told = (page: string) => `Plays here. ${siteName(page)} then sees your address, as on its own site.`;

/** The best video for something the user wants to do, large, above the answer. It takes the whole width while it plays. */
export function LeadVideo({ media }: { media: WebMedia[] }) {
  const video = media.find((m) => m.kind === "video" && m.lead);
  const src = video && videoPlayer(video.page);
  return video && src ? <Lead key={videoKey(video.page)} video={video} src={src} /> : null;
}

function Lead({ video, src }: { video: WebMedia; src: string }) {
  const { on, start, stop, button } = usePlaying();
  return (
    <section aria-label="Video" data-video className="gs-card-in scroll-my-6 overflow-hidden rounded-2xl border border-border bg-surface">
      <div className={cn("flex flex-col", !on && "@lg:flex-row")}>
        <div className={cn("relative aspect-video w-full shrink-0 overflow-hidden bg-surface-2", !on && "@lg:w-[56%]")}>
          {on ? (
            <Player src={src} title={video.title} />
          ) : (
            <button ref={button} type="button" aria-label={`Play ${video.title}`} title={told(video.page)} onClick={start} className="group block size-full">
              <Poster video={video} large />
            </button>
          )}
        </div>
        <div className={cn("flex min-w-0 flex-1 gap-3 p-3", on ? "items-center justify-between" : "flex-col justify-center gap-2 @lg:p-4")}>
          <div className="min-w-0">
            <h2 title={video.title} className={cn("font-medium leading-snug", on ? "truncate text-sm" : "line-clamp-3 text-[15px]")}>{video.title}</h2>
            {video.author && <p className="mt-0.5 truncate text-xs text-muted">{video.author}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2 text-xs">
            <OpenOnSite video={video} />
            {on && <StopButton onStop={stop} />}
          </div>
        </div>
      </div>
    </section>
  );
}

const CARD = "group flex h-full w-full gap-3 rounded-xl border border-border bg-surface p-2 text-left transition duration-200 hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-md";

function Card({ video, delay }: { video: WebMedia; delay: number }) {
  const { on, start, stop, button } = usePlaying();
  const src = videoPlayer(video.page);
  const inside = (
    <>
      <span className="relative aspect-video w-36 shrink-0 self-start overflow-hidden rounded-lg bg-surface-2">
        <Poster video={video} />
      </span>
      <span className="flex min-w-0 flex-col justify-between py-0.5">
        <span className="line-clamp-2 text-[13px] font-medium leading-snug">{video.title}</span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted">
          <span className="truncate">{[video.author, siteName(video.page)].filter(Boolean).join(" · ")}</span>
          {!src && <ExternalLink size={11} className="shrink-0" />}
        </span>
      </span>
    </>
  );
  return (
    <li className={cn("gs-card-in min-w-0", on && "@lg:col-span-2")} style={{ animationDelay: `${delay}ms` }}>
      {src && on ? (
        <div data-video className="scroll-my-6 overflow-hidden rounded-2xl border border-border bg-surface">
          <div className="relative aspect-video w-full">
            <Player src={src} title={video.title} />
          </div>
          <div className="flex items-center justify-between gap-3 p-3">
            <p title={video.title} className="min-w-0 truncate text-sm font-medium">{video.title}</p>
            <div className="flex shrink-0 items-center gap-2 text-xs">
              <OpenOnSite video={video} />
              <StopButton onStop={stop} />
            </div>
          </div>
        </div>
      ) : src ? (
        <button ref={button} type="button" aria-label={`Play ${video.title}`} title={told(video.page)} onClick={start} className={CARD}>
          {inside}
        </button>
      ) : (
        <a href={video.page} target="_blank" rel="noreferrer noopener" className={CARD}>
          {inside}
        </a>
      )}
    </li>
  );
}

/** Videos as small cards: the picture with its length, the title and where it is. One that is played grows to full width. */
export function VideoCards({ media, max }: { media: WebMedia[]; max: number }) {
  const all = media.filter((m) => m.kind === "video");
  const videos = all.slice(0, max);
  if (!videos.length) return null;
  return (
    <section aria-label="Videos" className="gs-rise">
      <h2 className="mb-2 text-xs font-medium text-muted">Videos</h2>
      <ul className="grid grid-flow-dense grid-cols-1 gap-3 @lg:grid-cols-2">
        {videos.map((m, i) => (
          <Card key={videoKey(m.page)} video={m} delay={i * 70} />
        ))}
      </ul>
    </section>
  );
}
