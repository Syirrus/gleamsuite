"use client";
import * as React from "react";

export interface Host {
  /** Shows the assistant for a folder (null is the top of My Drive). */
  open: (folderId: string | null) => void;
  /** Re:Search's page area: the assistant draws itself there as a full page while it is on screen. */
  slot: (el: HTMLElement | null) => void;
  /** Goes to the start page with all topics, on the page itself. `write`: ready to write in its box. */
  home: (write?: boolean) => void;
  /** Opens research in Re:Search, as it was left if it is still there; with `ask`, that waits in the box, or is sent with `send`. */
  openResearch: (id: string, title: string, ask?: string, send?: boolean) => void;
  /** Research was deleted: its conversation closes. */
  dropResearch: (id: string) => void;
}

export const HostContext = React.createContext<Host>({ open: () => {}, slot: () => {}, home: () => {}, openResearch: () => {}, dropResearch: () => {} });
export const useAssistant = () => React.useContext(HostContext);

/** One conversation of this browser that is still there: worked on, waiting, or in no other list. */
export interface OpenTalk {
  run: number;
  /** Where it is saved; null before its first answer, and when nothing of it is kept. */
  id: string | null;
  title: string;
  /** Nothing of it is saved. */
  unsaved: boolean;
  /** A quick question, not one of the topics. */
  quick: boolean;
  /** Working, or waiting for the person. */
  state: "running" | "needs" | null;
}
export interface OpenTalks {
  list: OpenTalk[];
  /** The one in front. */
  front: number;
  go: (run: number) => void;
  close: (run: number) => void;
}
export const OpenContext = React.createContext<OpenTalks>({ list: [], front: 0, go: () => {}, close: () => {} });
/** Apart from the rest: this changes while they work. */
export const useOpenTalks = () => React.useContext(OpenContext);
