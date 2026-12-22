"use client";
import * as React from "react";
import { Film, ImageIcon, Music } from "lucide-react";
import { SLIDE_H, SLIDE_W, type MasterSlide, type SlideElement } from "@gleamsuite/core";
import {
  LINE_HEIGHT,
  TEXT_PAD_X,
  TEXT_PAD_Y,
  hasText,
  isNoColor,
  isShape,
  resolveFill,
  resolveText,
  type SlideData,
} from "./model";

export interface SlideViewProps {
  slide: SlideData;
  master: MasterSlide;
  /** 1-based position in the deck, drawn when the master shows slide numbers. */
  number: number;
  /**
   * How video and audio are drawn: "static" is a placeholder (thumbnails, print),
   * "live" mounts the player but ignores the pointer, "playable" lets the viewer use the controls.
   */
  media?: "static" | "live" | "playable";
  /** In "live" mode, the one element whose player accepts the pointer. */
  playableId?: string | null;
  /** Element whose text is being edited in place and is therefore not drawn. */
  hideTextId?: string | null;
}

export function textCss(el: SlideElement, master: MasterSlide): React.CSSProperties {
  const t = resolveText(el, master);
  return {
    color: t.color,
    fontFamily: t.fontFamily,
    fontSize: t.fontSize,
    fontWeight: t.bold ? 700 : 400,
    fontStyle: t.italic ? "italic" : "normal",
    textDecoration: [t.underline && "underline", t.strike && "line-through"].filter(Boolean).join(" ") || undefined,
    textAlign: t.align,
    lineHeight: LINE_HEIGHT,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  };
}

export function boxCss(el: SlideElement): React.CSSProperties {
  return {
    position: "absolute",
    left: el.x,
    top: el.y,
    width: el.w,
    height: el.h,
    transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
  };
}

function Placeholder({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <div
      style={{
        width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
        background: "#2a2a2a", color: "#d8d8d8", fontSize: 14, fontFamily: "system-ui, sans-serif", overflow: "hidden",
      }}
    >
      {icon}
      <span>{label}</span>
    </div>
  );
}

function ElementView({
  el, master, media, playable, hideText,
}: { el: SlideElement; master: MasterSlide; media: "static" | "live" | "playable"; playable: boolean; hideText: boolean }) {
  const box = boxCss(el);

  if (hasText(el)) {
    const shape = isShape(el);
    const fill = resolveFill(el, master);
    return (
      <div
        style={{
          ...box,
          display: "flex",
          flexDirection: "column",
          justifyContent: shape ? "center" : "flex-start",
          padding: `${TEXT_PAD_Y}px ${TEXT_PAD_X}px`,
          boxSizing: "border-box",
          overflow: "hidden",
          background: fill ?? undefined,
          border: isNoColor(el.stroke) ? undefined : `2px solid ${el.stroke}`,
          borderRadius: el.type === "ellipse" ? "50%" : undefined,
        }}
      >
        {!hideText && el.text ? <div style={textCss(el, master)}>{el.text}</div> : null}
      </div>
    );
  }

  if (el.type === "image") {
    return (
      <div style={box}>
        {el.src ? (
          <img src={el.src} alt={el.alt ?? ""} draggable={false} style={{ width: "100%", height: "100%", objectFit: "fill", display: "block" }} />
        ) : (
          <Placeholder icon={<ImageIcon size={20} />} label="Image" />
        )}
      </div>
    );
  }

  const pointerEvents = media === "playable" || playable ? "auto" : "none";
  if (el.type === "video") {
    return (
      <div style={box} data-slide-media>
        {media === "static" || !el.src ? (
          <Placeholder icon={<Film size={20} />} label="Video" />
        ) : (
          <video src={el.src} controls preload="metadata" playsInline style={{ width: "100%", height: "100%", background: "#000", pointerEvents }} />
        )}
      </div>
    );
  }
  return (
    <div style={{ ...box, display: "flex", alignItems: "center" }} data-slide-media>
      {media === "static" || !el.src ? (
        <Placeholder icon={<Music size={20} />} label="Audio" />
      ) : (
        <audio src={el.src} controls preload="metadata" style={{ width: "100%", pointerEvents }} />
      )}
    </div>
  );
}

function SlideViewImpl({ slide, master, number, media = "static", playableId, hideTextId }: SlideViewProps) {
  return (
    <div
      style={{
        position: "relative",
        width: SLIDE_W,
        height: SLIDE_H,
        overflow: "hidden",
        background: slide.background || master.background,
        fontFamily: master.bodyFont,
      }}
    >
      {slide.elements.map((el) => (
        <ElementView key={el.id} el={el} master={master} media={media} playable={playableId === el.id} hideText={hideTextId === el.id} />
      ))}
      {master.footer && (
        <div
          style={{
            position: "absolute", left: 40, bottom: 14, maxWidth: SLIDE_W - 160, fontSize: 12, lineHeight: 1.3,
            color: master.bodyColor, opacity: 0.75, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
          }}
        >
          {master.footer}
        </div>
      )}
      {master.showSlideNumber && (
        <div style={{ position: "absolute", right: 40, bottom: 14, fontSize: 12, lineHeight: 1.3, color: master.bodyColor, opacity: 0.75 }}>
          {number}
        </div>
      )}
    </div>
  );
}

function sameSlide(a: SlideData, b: SlideData): boolean {
  if (a === b) return true;
  if (a.id !== b.id || a.background !== b.background || a.elements.length !== b.elements.length) return false;
  // Element objects are immutable in the shared document, so identity is enough.
  return a.elements.every((e, i) => e === b.elements[i]);
}

/** The one renderer for a slide: stage, thumbnails, presenting and print all use it. Always 960x540; scale it from outside. */
export const SlideView = React.memo(
  SlideViewImpl,
  (a, b) =>
    sameSlide(a.slide, b.slide) && a.master === b.master && a.number === b.number && a.media === b.media &&
    a.playableId === b.playableId && a.hideTextId === b.hideTextId,
);

/** A slide scaled to a given width. */
export function ScaledSlide({ width, className, ...props }: SlideViewProps & { width: number; className?: string }) {
  const scale = width / SLIDE_W;
  return (
    <div className={className} style={{ width, height: SLIDE_H * scale, overflow: "hidden", position: "relative" }}>
      <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0", width: SLIDE_W, height: SLIDE_H }}>
        <SlideView {...props} />
      </div>
    </div>
  );
}
