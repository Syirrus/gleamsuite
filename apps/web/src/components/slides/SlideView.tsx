"use client";
import * as React from "react";
import { Film, ImageIcon, Music } from "lucide-react";
import { LINE_WIDTH, SHAPES, SLIDE_H, SLIDE_W, dashOf, drawLine, shapeOf, shapePath, type MasterSlide, type SlideElement } from "@gleamsuite/core";
import { RichText } from "./RichText";
import { SlideChartView } from "./SlideChart";
import type { SlidePlay } from "./play";
import { TEXT_PAD_X, TEXT_PAD_Y, hasText, isChart, resolveFill, resolveStroke, textPads, verticalAlign, tableLayout, type SlideData } from "@gleamsuite/core/slides";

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
  /** Lets the viewer open links in the text. Off for thumbnails and while editing. */
  links?: boolean;
  /** How the slide comes in when it is presented; without it everything is simply there. */
  play?: SlidePlay;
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

/** Where the text of a box sits in it, for a column of flex items. */
export const JUSTIFY = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;

function TableView({ el, master, hideTextId, links }: { el: SlideElement; master: MasterSlide; hideTextId?: string | null; links?: boolean }) {
  const { cells, line } = tableLayout(el, master);
  return (
    <div role="table" style={{ ...boxCss(el), transform: undefined }}>
      {cells.map((cell) => (
        <div
          key={cell.el.id}
          role="cell"
          style={{
            position: "absolute", left: cell.el.x - el.x, top: cell.el.y - el.y, width: cell.el.w, height: cell.el.h,
            display: "flex", flexDirection: "column", justifyContent: JUSTIFY[verticalAlign(cell.el)],
            padding: `${TEXT_PAD_Y}px ${TEXT_PAD_X}px`, boxSizing: "border-box", background: cell.background ?? undefined,
          }}
        >
          {/* Drawn over the edge, so cells side by side share one line. */}
          {line && <div style={{ position: "absolute", inset: -0.5, border: `1px solid ${line}`, pointerEvents: "none" }} />}
          {hideTextId !== cell.el.id && cell.el.text ? <RichText el={cell.el} master={cell.master} links={links} /> : null}
        </div>
      ))}
    </div>
  );
}

/** The filled and outlined shape behind the text of a box. The outline is centred on its edge, as in PowerPoint. */
function Outline({ el, master }: { el: SlideElement; master: MasterSlide }) {
  const fill = resolveFill(el, master);
  const stroke = resolveStroke(el, master);
  if (!fill && !stroke) return null;
  const width = el.strokeWidth ?? LINE_WIDTH;
  const pen = stroke ? { stroke, strokeWidth: width, strokeDasharray: dashOf(el.dash, width)?.join(" ") } : {};
  const kind = shapeOf(el);
  const lid = kind && SHAPES[kind].lid?.(el.w, el.h);
  return (
    <svg aria-hidden width={el.w} height={el.h} style={{ position: "absolute", left: 0, top: 0, overflow: "visible", pointerEvents: "none" }}>
      <path d={shapePath(el)} fill={fill ?? "none"} {...pen} />
      {lid && <path d={lid} fill={fill ? "#ffffff40" : "none"} {...pen} />}
    </svg>
  );
}

function LineView({ el, master, elements }: { el: SlideElement; master: MasterSlide; elements: SlideElement[] }) {
  const color = resolveStroke(el, master) ?? undefined;
  const width = el.strokeWidth ?? LINE_WIDTH;
  const { path, heads } = drawLine(el, elements);
  return (
    <svg aria-hidden width={SLIDE_W} height={SLIDE_H} style={{ position: "absolute", left: 0, top: 0, overflow: "visible", pointerEvents: "none" }}>
      <path d={path} fill="none" stroke={color} strokeWidth={width} strokeDasharray={dashOf(el.dash, width)?.join(" ")} strokeLinejoin="round" />
      {heads.map((d, i) => <path key={i} d={d} fill={color} />)}
    </svg>
  );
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
  el, slide, master, media, playable, hideTextId, links, play,
}: { el: SlideElement; slide: SlideData; master: MasterSlide; media: "static" | "live" | "playable"; playable: boolean; hideTextId?: string | null; links?: boolean; play?: SlidePlay }) {
  const box = boxCss(el);

  if (isChart(el)) return <SlideChartView el={el} elements={slide.elements} background={slide.background} master={master} media={media} play={play} />;

  if (el.type === "table") return el.table ? <TableView el={el} master={master} hideTextId={hideTextId} links={links} /> : null;

  if (el.type === "line") return <LineView el={el} master={master} elements={slide.elements} />;

  if (hasText(el)) {
    const { l, t, r, b } = textPads(el);
    return (
      <div style={box}>
        <Outline el={el} master={master} />
        {hideTextId !== el.id && el.text ? (
          <div
            style={{
              position: "absolute", inset: 0, display: "flex", flexDirection: "column", justifyContent: JUSTIFY[verticalAlign(el)],
              padding: `${t}px ${r}px ${b}px ${l}px`, boxSizing: "border-box", overflow: "hidden",
            }}
          >
            <RichText el={el} master={master} links={links} />
          </div>
        ) : null}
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

function SlideViewImpl({ slide, master, number, media = "static", playableId, hideTextId, links, play }: SlideViewProps) {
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
      {play?.leaving && <div className="slides-leaving" style={{ background: play.leaving }} />}
      {slide.elements.map((el) => {
        const view = <ElementView key={el.id} el={el} slide={slide} master={master} media={media} playable={playableId === el.id} hideTextId={hideTextId} links={links} play={play} />;
        return play?.enter?.has(el.id) ? <div key={el.id} className={`slides-enter-${play.enter.get(el.id)!}`}>{view}</div> : view;
      })}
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

export function sameSlide(a: SlideData, b: SlideData): boolean {
  if (a === b) return true;
  if (a.id !== b.id || a.background !== b.background || a.elements.length !== b.elements.length) return false;
  // Element objects are never changed in place, so identity is enough.
  return a.elements.every((e, i) => e === b.elements[i]);
}

/** The one renderer for a slide: stage, thumbnails, presenting and print all use it. Always 960x540; scale it from outside. */
export const SlideView = React.memo(
  SlideViewImpl,
  (a, b) =>
    sameSlide(a.slide, b.slide) && a.master === b.master && a.number === b.number && a.media === b.media &&
    a.playableId === b.playableId && a.hideTextId === b.hideTextId && a.links === b.links && a.play === b.play,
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
