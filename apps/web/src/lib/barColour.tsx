"use client";
import * as React from "react";
import { usePathname } from "next/navigation";
import { still } from "./motion";

/** Higher than the 10 pixels below which an iPhone takes no notice. */
const STRIP = 12;
/** How much of it is seen: the round buttons of a bar begin right below. */
const SEEN = 8;

let look: (() => void) | null = null;
/** To be called when another screen comes to the front, or its top changes colour. Waits until nothing slides. */
export const barColour = (): void => void still().then(() => look?.());
/** The same at once, for the player: it covers the whole screen before it has come to rest. */
export const barColourNow = (): void => look?.();

/** The screen in front, when its top has a colour of its own (`--edge`). */
const front = (): HTMLElement | null => {
  const views = [...document.querySelectorAll<HTMLElement>(".app-view:not([data-below], [data-leaving], [hidden])")];
  return document.querySelector<HTMLElement>("dialog.mu-now[open]:not([data-leaving])") ?? views.at(-1) ?? null;
};
/** `color-mix()` and the like as three plain numbers, which every phone knows. */
const plain = (colour: string, within: HTMLElement): string => {
  const probe = within.appendChild(document.createElement("i"));
  probe.style.cssText = `display:none;color:${colour}`;
  const said = getComputedStyle(probe).color;
  probe.remove();
  const parts = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)/.exec(said);
  return parts ? `rgb(${parts.slice(1).map((n) => Math.round(Number(n) * 255)).join(", ")})` : said;
};

/**
 * The phone's own bar, with the time and the battery, takes the colour of what is below it. Android and older iPhones
 * go by a tag. From iOS 26 on, an iPhone goes by what is fixed along the top edge, but only looks again when something
 * new comes to stand there. So a strip in the new colour stands there for a moment whenever the colour changes; it
 * covers nothing but the edge of a bar that has the same colour.
 */
export function BarColour() {
  const app = /^\/m(\/|$)/.test(usePathname() ?? "");
  React.useEffect(() => {
    if (!app && !window.matchMedia("(display-mode: standalone)").matches) return;
    const root = document.documentElement;
    let last = "";
    let tag: HTMLMetaElement | null = null;
    let strip: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const set = () => {
      // The app's screens have the colour of the page, the web version's bars that of a card.
      const screen = app ? front() : null;
      const own = screen ? getComputedStyle(screen).getPropertyValue("--edge").trim() : "";
      const colour = own ? plain(own, screen!) : getComputedStyle(root).getPropertyValue(app ? "--bg" : "--surface").trim();
      if (!colour || colour === last) return;
      last = colour;
      tag?.remove();
      document.head.append((tag = Object.assign(document.createElement("meta"), { name: "theme-color", content: colour })));
      strip?.remove();
      clearTimeout(timer);
      strip = document.createElement("div");
      strip.setAttribute("aria-hidden", "true");
      strip.style.cssText = `position:fixed;top:0;left:0;right:0;height:${STRIP}px;clip-path:inset(0 0 ${STRIP - SEEN}px);pointer-events:none;z-index:2147483000;background:${colour}`;
      // The player lies above everything else in the page.
      (screen instanceof HTMLDialogElement ? screen : document.body).append(strip);
      timer = setTimeout(() => strip?.remove(), 700);
    };
    set();
    look = set;
    const watch = new MutationObserver(set);
    watch.observe(root, { attributes: true, attributeFilter: ["class", "style"] });
    // The styles of a look are written into the head, now or later.
    watch.observe(document.head, { childList: true, characterData: true, subtree: true });
    return () => {
      look = null;
      watch.disconnect();
      clearTimeout(timer);
      strip?.remove();
      tag?.remove();
    };
  }, [app]);
  return null;
}
