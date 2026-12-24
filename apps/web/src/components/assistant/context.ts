"use client";
import * as React from "react";

export interface Host {
  /** Shows the assistant for a folder (null is the top of My Drive). */
  open: (folderId: string | null) => void;
  /** Re:Search's page area: the assistant draws itself there as a full page while it is on screen. */
  slot: (el: HTMLElement | null) => void;
  /** Goes to the search box with all topics under it, on the page itself. */
  home: () => void;
  /** Opens research as a tab in Re:Search, or goes to the tab it already has; with `ask`, that waits in the box, or is sent with `send`. */
  openResearch: (id: string, title: string, ask?: string, send?: boolean) => void;
  /** Research was deleted: its tab closes. */
  dropResearch: (id: string) => void;
}

export const HostContext = React.createContext<Host>({ open: () => {}, slot: () => {}, home: () => {}, openResearch: () => {}, dropResearch: () => {} });
export const useAssistant = () => React.useContext(HostContext);
