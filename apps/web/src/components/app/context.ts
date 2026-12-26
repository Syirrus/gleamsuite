"use client";
import * as React from "react";
import type { AddonChoice, AIPublicConfig, Branding, User } from "@gleamsuite/core";
import type { Attached } from "./chat";

/** What the screens of the app share. */
export interface App {
  user: User;
  branding: Branding;
  /** What the assistant here can do; null until it is known. */
  status: AIPublicConfig | null;
  online: boolean;
  /** In the web version, where sys:admin has these screens beside the menu of the page. */
  desk?: boolean;
  openMenu: () => void;
  /** Takes the screen on top away. */
  back: () => void;
  newChat: () => void;
  /** Starts a chat with a question, from wherever that was asked. */
  begin: (text: string, o?: { research?: boolean; web?: boolean; folderId?: string | null; refs?: Attached[]; addon?: AddonChoice }) => void;
  openChat: (id: string) => void;
  /** The servers of sys:admin, or one of them. */
  openServers: (id?: string) => void;
  /** Opens a file: in the app what it can show, the rest in the web version. */
  openFile: (file: { id: string; name: string; kind: string; mime?: string | null }) => void;
  /** Opens a file in the web version, with everything that has. Its way back leads here again. */
  openFull: (file: { id: string; name: string; kind: string }) => void;
}

export const AppContext = React.createContext<App | null>(null);
export function useApp(): App {
  const app = React.useContext(AppContext);
  if (!app) throw new Error("Outside of the app");
  return app;
}

const WEB_KEY = "gleamsuite.ai.web";
/** Whether requests may look things up on the web: the same switch as beside the box in the web version. */
export const webKept = () => {
  try {
    return localStorage.getItem(WEB_KEY) === "on";
  } catch {
    return false;
  }
};
/** The switch for it, where the options are; null where nothing can be looked up. */
export function useWebSwitch(status: AIPublicConfig | null): { on: boolean; set: (on: boolean) => void } | null {
  const [on, set] = React.useState(false);
  React.useEffect(() => set(webKept()), []);
  return status?.webSearch && !status.simple ? { on, set: (next) => (keepWeb(next), set(next)) } : null;
}
export const keepWeb = (on: boolean) => {
  try {
    localStorage.setItem(WEB_KEY, on ? "on" : "off");
  } catch {
    /* private mode: this time only */
  }
};
