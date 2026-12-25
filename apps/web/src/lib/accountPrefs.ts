"use client";
import * as React from "react";
import { SQUISHES, TEXT_EFFECTS, VOICE_SHAPES, type Squish, type TextEffect, type UserPrefs, type VoiceShape } from "@gleamsuite/core";
import { api } from "./api";

/*
 * Choices that belong to the person and follow them to every device: how answers come in, how their voice is drawn, how a
 * long chat is compacted, and whether what they say is tidied up. The browser keeps a copy, so the choice is there before the account is known and for visitors without one.
 */

const EFFECT = "gleamsuite.text-effect";
const VOICE = "gleamsuite.voice-shape";
const SQUISH = "gleamsuite.squish";
const RAMBLE = "gleamsuite.ramble";
/** Whose choices the copy holds: on a shared computer the next person does not take them over. */
const WHOSE = "gleamsuite.prefs-of";
const EVENT = "gs:prefs";

const get = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const put = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode: nothing to remember it in */
  }
};

/** What this browser has, without what was never chosen. */
export function keptPrefs(): UserPrefs {
  const effect = get(EFFECT) as TextEffect | null;
  const voice = get(VOICE) as VoiceShape | null;
  const squish = get(SQUISH) as Squish | null;
  const ramble = get(RAMBLE);
  return { ...(effect && TEXT_EFFECTS.includes(effect) ? { effect } : {}), ...(voice && VOICE_SHAPES.includes(voice) ? { voice } : {}), ...(squish && SQUISHES.includes(squish) ? { squish } : {}), ...(ramble ? { ramble: ramble === "on" } : {}) };
}

function copy(prefs: UserPrefs) {
  if (prefs.effect !== undefined) put(EFFECT, prefs.effect);
  if (prefs.voice !== undefined) put(VOICE, prefs.voice);
  if (prefs.squish !== undefined) put(SQUISH, prefs.squish);
  if (prefs.ramble !== undefined) put(RAMBLE, prefs.ramble ? "on" : "off");
  window.dispatchEvent(new Event(EVENT));
}

let signedIn = false;
/** Tells the account. When that fails the choice holds in this browser, and the account keeps the one it had. */
const tell = (prefs: UserPrefs) => void api("/auth/me", { method: "PATCH", body: { prefs } }).catch(() => {});

/** Takes effect at once, here and on the person's other devices when they next open GleamSuite. */
export function choosePrefs(prefs: UserPrefs) {
  copy(prefs);
  if (signedIn) tell(prefs);
}

export function onPrefs(changed: () => void): () => void {
  window.addEventListener(EVENT, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(EVENT, changed);
    window.removeEventListener("storage", changed);
  };
}

/**
 * Brings browser and account together when a page opens. The account's choice counts; one that only this browser has,
 * from before accounts kept them, goes into the account.
 */
export function AccountPrefs({ id, prefs }: { id: string; prefs: UserPrefs }) {
  React.useEffect(() => {
    signedIn = true;
    const whose = get(WHOSE);
    if (whose && whose !== id) for (const key of [EFFECT, VOICE, SQUISH, RAMBLE]) put(key, null);
    put(WHOSE, id);
    const here = keptPrefs();
    const only = Object.fromEntries(Object.entries(here).filter(([name]) => prefs[name as keyof UserPrefs] === undefined)) as UserPrefs;
    copy(prefs);
    if (Object.keys(only).length) tell(only);
    return () => {
      signedIn = false;
    };
    // As the account had them when the page was opened: later choices are made here.
  }, [id]);
  return null;
}
