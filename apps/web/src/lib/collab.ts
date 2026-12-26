"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { Awareness } from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { canComment, canEdit, type Collaborator, type FileKind, type FileMeta, type Role, type User } from "@gleamsuite/core";
import { ASSISTANT_ORIGIN, CLOSE_RELOAD, CLOSE_UNAUTHORIZED, MESSAGE_SAVED, MESSAGE_YOURS } from "@gleamsuite/core/sync";
import { api, ApiError } from "./api";
import { copiesOf, dropCopies, keepCopy, type UnsentCopy } from "./unsent";

export interface Collab {
  fileId: string;
  file: FileMeta;
  doc: Y.Doc;
  provider: WebsocketProvider;
  awareness: Awareness;
  /** The current user's role on this file. */
  role: Role;
  /** True for viewers and commenters: the server discards their document changes. */
  readOnly: boolean;
  canComment: boolean;
  user: Collaborator;
  /** The connection behind it, which knows whether the edits made here have been saved. */
  live: LiveDoc;
}

export interface CollabState {
  collab: Collab | null;
  /** True once the first full sync with the server finished. */
  synced: boolean;
  connected: boolean;
  error: { status: number; message: string } | null;
  /** Edits from an earlier visit, kept in this browser, were added to the file as it opened. */
  recovered: boolean;
  /** Edits that can no longer be added to this file; the person decides what becomes of them. */
  lost: UnsentCopy[];
}

interface Ticket {
  ticket: string;
  /** Which edition of the document this is. A restored version starts a new one, which old copies must not be merged into. */
  epoch: number;
  wsUrl: string;
  role: Role;
  user: Collaborator;
  file: FileMeta;
}

/** Edits made here: stored on the server, on their way, or unable to get there at the moment. */
export type SaveState = "saved" | "saving" | "unsent";
export interface SaveStatus {
  save: SaveState;
  /** False when this browser could not keep a copy of unsent edits, so they exist only in this tab. */
  kept: boolean;
}

const SAVED: SaveStatus = { save: "saved", kept: true };
/** The server answers in about two seconds. Edits it has not confirmed after this long are treated as not getting through. */
const OVERDUE_MS = 3000;
/** A closed document stays connected this long for its last edits to be confirmed. */
const LINGER_MS = 5000;
const BACKGROUND_LINGER_MS = 30_000;
const COPY_EVERY_MS = 1000;

const getTicket = (fileId: string) => api<Ticket>(`/files/${fileId}/ticket`, { method: "POST" });
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** So long one address is tried before the other. */
const LINE_MS = 2500;
/** The address that worked last, kept in this browser: the next file opens over it right away. */
const LINE_KEY = "gs-live-line";
const lastLine = () => {
  try {
    return localStorage.getItem(LINE_KEY);
  } catch {
    return null;
  }
};

/** Why a document can go no further: replaced by another edition or with other rights, closed to this person, or signed out. */
type EndReason = "replaced" | "denied" | "signed-out";

/**
 * One open document and its connection. It knows which edits the server has confirmed storing. While edits cannot
 * get through it keeps a copy of them in this browser and asks before the tab is closed. When the server turns the
 * connection away it gets a new ticket and carries on with the same document, unless that document was replaced.
 */
export class LiveDoc {
  readonly doc = new Y.Doc();
  readonly provider: WebsocketProvider;
  /** Called once when this document can go no further. `copy` holds edits this browser could not keep. */
  onEnd: (why: EndReason, copy: UnsentCopy | null) => void = () => {};

  private readonly key: string;
  private readonly editable: boolean;
  /** Edits made here, counted; how many of them the server says are stored; and up to which it was last asked. */
  private made = 0;
  private stored = 0;
  private asked = 0;
  /** Since when the oldest unconfirmed edit has been waiting. */
  private waitingSince = 0;
  private askTimer: ReturnType<typeof setTimeout> | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;

  /** Up to which edit the copy in this browser goes; 0 when there is none. */
  private copied = 0;
  private copying = false;
  private copiedAt = 0;
  private copyCost = 0;
  /** Copies from earlier visits that were merged in, to delete once their edits are stored. */
  private merged: string[] = [];

  /** The addresses it can be reached at, and which one is tried now. */
  private readonly lines: string[];
  private line = 0;
  private lineTimer: ReturnType<typeof setTimeout> | null = null;

  private attempts = 0;
  private renewing = false;
  private ended = false;
  private leaving = false;
  private released = false;
  private destroyed = false;

  private status: SaveStatus = SAVED;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly fileId: string, private readonly ticket: Ticket) {
    this.editable = canEdit(ticket.role);
    this.key = `${fileId}:${ticket.user.id ?? "guest"}:${this.doc.clientID}`;
    this.lines = linesTo(ticket.wsUrl);
    this.provider = new WebsocketProvider(this.lines[0]!, fileId, this.doc, { connect: false, params: { ticket: ticket.ticket } });
    this.take(Math.max(0, this.lines.indexOf(lastLine() ?? "")));
    // Tabs of this browser also exchange edits directly. Only those with the same edition may, or a tab that still
    // holds a replaced document would bring its text back.
    this.provider.bcChannel += `#${ticket.epoch}`;
    this.provider.messageHandlers[MESSAGE_SAVED] = (_encoder, decoder) => this.confirmed(decoding.readVarUint(decoder));
    this.provider.messageHandlers[MESSAGE_YOURS] = (_encoder, decoder) => Y.applyUpdate(this.doc, decoding.readVarUint8Array(decoder), ASSISTANT_ORIGIN);
    this.doc.on("update", this.onUpdate);
    this.provider.on("sync", this.onSync);
    this.provider.on("connection-close", this.onClose);
    this.provider.on("status", this.onStatus);
    window.addEventListener("beforeunload", this.onBeforeUnload);
    document.addEventListener("visibilitychange", this.onHidden);
  }

  connect(): void {
    this.provider.connect();
  }

  /** The machine it tries to reach, for someone who wonders why a file does not open. */
  get place(): string {
    return new URL(this.lines[0]!).host;
  }

  private take(line: number): void {
    this.line = line % this.lines.length;
    this.provider.serverUrl = this.lines[this.line]!;
  }

  private readonly onStatus = ({ status }: { status: string }) => {
    if (this.lineTimer) clearTimeout(this.lineTimer);
    this.lineTimer = null;
    if (status === "connected") {
      try {
        localStorage.setItem(LINE_KEY, this.lines[this.line]!);
      } catch {}
    } else if (status === "connecting" && this.lines.length > 1) {
      // An address that nobody answers at says nothing for a minute or more.
      this.lineTimer = setTimeout(() => {
        if (this.provider.wsconnected || !this.provider.shouldConnect) return;
        this.provider.disconnect();
        this.take(this.line + 1);
        this.provider.connect();
      }, LINE_MS);
    }
  };

  /** For `useSaveStatus`. */
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly getStatus = () => this.status;

  /** Resolves once the server has every edit made here so far, so that it can go by the file as it is on this screen. */
  arrived(patienceMs = 10_000): Promise<void> {
    const upTo = this.made;
    // Someone may put the phone away right after asking, so this does not wait its turn.
    if (this.askTimer) clearTimeout(this.askTimer);
    this.ask(true);
    return new Promise((resolve, reject) => {
      const look = () => {
        if (this.stored >= upTo) resolve();
        else if (Date.now() > until || this.destroyed) reject(new Error("Your last edits have not reached the server yet. Try again when the file is saved."));
        else return void setTimeout(look, 20);
      };
      const until = Date.now() + patienceMs;
      look();
    });
  }

  /** Adds copies of unsent edits from earlier visits. Returns whether they brought anything the document did not have. */
  merge(copies: UnsentCopy[]): boolean {
    const before = this.made;
    for (const copy of copies) {
      Y.applyUpdate(this.doc, copy.state, "recovered");
      this.merged.push(copy.key);
    }
    if (this.made === this.stored) this.clearCopies();
    return this.made > before;
  }

  /**
   * Lets go of the document. It stays connected a little longer when its last edits are not confirmed yet, and
   * whatever is still unsent after that is left in this browser.
   */
  release(lingerMs = LINGER_MS): void {
    if (this.released) return;
    this.released = true;
    this.onEnd = () => {};
    if (this.made === this.stored) return this.destroy();
    this.provider.awareness.setLocalState(null);
    this.update();
    if (this.status.save === "unsent") void this.writeCopy();
    setTimeout(() => {
      if (this.made !== this.stored) void this.writeCopy();
      this.destroy();
    }, lingerMs);
  }

  private destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.askTimer) clearTimeout(this.askTimer);
    if (this.lineTimer) clearTimeout(this.lineTimer);
    if (this.ticker) clearInterval(this.ticker);
    window.removeEventListener("beforeunload", this.onBeforeUnload);
    document.removeEventListener("visibilitychange", this.onHidden);
    this.listeners.clear();
    this.provider.destroy();
    this.doc.destroy();
  }

  /* ---------- What the server has ---------- */

  private readonly onUpdate = (_update: Uint8Array, origin: unknown) => {
    // Changes that came over the connection are other people's; a viewer's own never count.
    if (origin === this.provider || origin === ASSISTANT_ORIGIN || !this.editable) return;
    if (this.made === this.stored) this.waitingSince = Date.now();
    this.made++;
    this.askTimer ??= setTimeout(() => this.ask(), 250);
    this.ticker ??= setInterval(this.tick, 500);
    this.update();
  };

  /** Asks the server to say when the edits so far are stored. Messages arrive in order, so this one follows them. */
  private readonly ask = (soon = false) => {
    this.askTimer = null;
    const { ws, wsconnected, synced } = this.provider;
    if (!ws || !wsconnected || !synced || ws.readyState !== WebSocket.OPEN || this.made <= (soon ? this.stored : Math.max(this.asked, this.stored))) return;
    this.asked = this.made;
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, MESSAGE_SAVED);
    encoding.writeVarUint(message, this.made);
    if (soon) encoding.writeVarUint(message, 1);
    ws.send(encoding.toUint8Array(message));
  };

  private readonly onSync = (synced: boolean) => {
    if (!synced) return;
    this.attempts = 0;
    // Edits made while away went out just before this, as the answer to the server's opening message.
    this.asked = this.stored;
    if (this.made !== this.stored) this.waitingSince = Date.now();
    this.ask();
    this.update();
  };

  private confirmed(upTo: number): void {
    if (upTo <= this.stored) return;
    this.stored = Math.min(upTo, this.made);
    this.waitingSince = Date.now();
    if (this.made === this.stored) {
      this.clearCopies();
      if (this.ticker) clearInterval(this.ticker);
      this.ticker = null;
    }
    this.update();
    if (this.released && this.made === this.stored) this.destroy();
  }

  private readonly tick = () => {
    this.update();
    if (this.status.save !== "unsent" || this.copied === this.made || this.copying) return;
    // A large document takes a while to pack, so it is packed less often.
    if (Date.now() - this.copiedAt >= Math.max(COPY_EVERY_MS, this.copyCost * 20)) void this.writeCopy();
  };

  private update(): void {
    const { wsconnected, synced } = this.provider;
    const save: SaveState =
      this.made === this.stored ? "saved" : wsconnected && synced && !this.ended && Date.now() - this.waitingSince < OVERDUE_MS ? "saving" : "unsent";
    const kept = this.status.kept;
    this.setStatus(save, kept);
  }

  private setStatus(save: SaveState, kept: boolean): void {
    if (save === this.status.save && kept === this.status.kept) return;
    this.status = { save, kept };
    for (const listener of this.listeners) listener();
  }

  /* ---------- The copy in this browser ---------- */

  private pack(): UnsentCopy {
    const { id: fileId, name, kind } = this.ticket.file;
    return { key: this.key, fileId, userId: this.ticket.user.id, name, kind, epoch: this.ticket.epoch, state: Y.encodeStateAsUpdate(this.doc), savedAt: Date.now() };
  }

  private async writeCopy(): Promise<boolean> {
    const upTo = this.made;
    const started = performance.now();
    const copy = this.pack();
    this.copyCost = performance.now() - started;
    this.copiedAt = Date.now();
    this.copying = true;
    const kept = await keepCopy(copy);
    this.copying = false;
    if (kept) this.copied = upTo;
    this.setStatus(this.status.save, kept);
    // The server confirmed everything while the copy was being written.
    if (this.made === this.stored) this.clearCopies();
    return kept;
  }

  private clearCopies(): void {
    const keys = this.copied > 0 ? [this.key, ...this.merged] : this.merged;
    this.copied = 0;
    this.merged = [];
    if (keys.length) void dropCopies(keys);
  }

  private readonly onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (this.leaving) return;
    this.update();
    if (this.status.save !== "unsent") return;
    if (this.copied !== this.made) void this.writeCopy();
    event.preventDefault();
  };

  /** Phones close a tab in the background without asking, so the copy is brought up to date when it is hidden. */
  private readonly onHidden = () => {
    if (document.visibilityState !== "hidden" || this.leaving) return;
    this.update();
    if (this.status.save === "unsent" && this.copied !== this.made) void this.writeCopy();
  };

  /* ---------- Being turned away ---------- */

  private readonly onClose = (event: CloseEvent | null) => {
    // Closed before it was open: the next try goes to the other address.
    if (event && !this.provider.wsconnected) this.take(this.line + 1);
    if (event?.code === CLOSE_RELOAD || event?.code === CLOSE_UNAUTHORIZED) void this.renew();
    this.update();
  };

  /**
   * The server turned this connection away: its ticket ran out, the document was replaced, or access changed. A new
   * ticket says which. When it is for the same document with the same rights, the connection carries on with it, and
   * edits made in the meantime go out as they do after any interruption.
   */
  private async renew(): Promise<void> {
    if (this.renewing || this.ended) return;
    this.renewing = true;
    // The provider would keep trying the old ticket.
    this.provider.shouldConnect = false;
    try {
      for (;;) {
        await pause(Math.min(this.attempts++ * 1000, 15_000));
        if (this.destroyed) return;
        let fresh: Ticket;
        try {
          fresh = await getTicket(this.fileId);
        } catch (err) {
          const status = err instanceof ApiError ? err.status : 0;
          if (status === 401) return await this.end("signed-out");
          if (status === 403 || status === 404) return await this.end("denied");
          continue;
        }
        if (this.destroyed) return;
        if (fresh.epoch !== this.ticket.epoch || canEdit(fresh.role) !== this.editable) return await this.end("replaced");
        this.provider.params = { ticket: fresh.ticket };
        this.provider.connect();
        return;
      }
    } finally {
      this.renewing = false;
    }
  }

  private async end(why: EndReason): Promise<void> {
    this.ended = true;
    this.provider.disconnect();
    this.update();
    const unsent = this.made !== this.stored;
    const kept = !unsent || (await this.writeCopy());
    // Safe to leave without asking: the page that opens next deals with the copy.
    this.leaving = kept;
    this.onEnd(why, kept ? null : this.pack());
  }
}

/** Whether the edits made here have been saved. Re-renders only when that changes. */
export const useSaveStatus = (collab: Collab): SaveStatus => useSyncExternalStore(collab.live.subscribe, collab.live.getStatus, () => SAVED);

const toLogin = () => {
  window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
};

const collabOf = (live: LiveDoc, fileId: string, ticket: Ticket): Collab => ({
  fileId,
  file: ticket.file,
  doc: live.doc,
  provider: live.provider,
  awareness: live.provider.awareness,
  role: ticket.role,
  readOnly: !canEdit(ticket.role),
  canComment: canComment(ticket.role),
  user: ticket.user,
  live,
});

/**
 * Opens the shared Yjs document for a file. Fetches a short-lived ticket,
 * connects over WebSocket and publishes the user's identity for presence.
 * Edits an earlier visit could not send are added once the document is there.
 */
export function useCollab(fileId: string): CollabState {
  const [state, setState] = useState<CollabState>({ collab: null, synced: false, connected: false, error: null, recovered: false, lost: [] });

  useEffect(() => {
    let cancelled = false;
    let live: LiveDoc | null = null;

    (async () => {
      let ticket: Ticket;
      try {
        ticket = await getTicket(fileId);
      } catch (err) {
        if (cancelled) return;
        const status = err instanceof ApiError ? err.status : 500;
        if (status === 401) return toLogin();
        // Closed to this person now, but edits they made before may still be here.
        let lost: UnsentCopy[] = [];
        if (status === 403 || status === 404) {
          const me = await api<{ user: User }>("/auth/me").catch(() => null);
          lost = await copiesOf(fileId, me?.user.id ?? null);
          if (cancelled) return;
        }
        setState((s) => ({ ...s, lost, error: { status, message: err instanceof Error ? err.message : "Failed to open file" } }));
        return;
      }
      if (cancelled) return;

      const copies = copiesOf(fileId, ticket.user.id);
      const opened = new LiveDoc(fileId, ticket);
      live = opened;
      const { provider } = opened;
      provider.awareness.setLocalStateField("user", ticket.user);
      let first = true;
      provider.on("sync", (synced: boolean) => {
        if (!synced || !first) return;
        first = false;
        void copies.then((all) => {
          if (cancelled) return;
          const fits = (c: UnsentCopy) => canEdit(ticket.role) && c.epoch === ticket.epoch;
          const recovered = opened.merge(all.filter(fits));
          setState((s) => ({ ...s, synced: true, recovered, lost: all.filter((c) => !fits(c)) }));
        });
      });
      provider.on("status", ({ status }: { status: string }) => {
        setState((s) => ({ ...s, connected: status === "connected" }));
      });
      opened.onEnd = (why, copy) => {
        // Nothing left here that is not kept elsewhere: start over with the document as it is now.
        if (!copy) return why === "signed-out" ? toLogin() : window.location.reload();
        setState((s) => ({ ...s, lost: [copy] }));
      };

      setState({ collab: collabOf(opened, fileId, ticket), synced: false, connected: false, error: null, recovered: false, lost: [] });
      opened.connect();
    })();

    return () => {
      cancelled = true;
      live?.release();
    };
  }, [fileId]);

  return state;
}

export interface Peer extends Collaborator {
  clientId: number;
}

/** Other people currently in the document (one entry per browser tab). */
export function usePeers(awareness: Awareness | null | undefined): Peer[] {
  const [peers, setPeers] = useState<Peer[]>([]);
  useEffect(() => {
    if (!awareness) return;
    const update = () => {
      const next: Peer[] = [];
      awareness.getStates().forEach((s, clientId) => {
        if (clientId !== awareness.clientID && s.user) next.push({ clientId, ...(s.user as Collaborator) });
      });
      setPeers(next);
    };
    update();
    awareness.on("change", update);
    return () => awareness.off("change", update);
  }, [awareness]);
  return peers;
}

/** Re-renders whenever the given Yjs type (or anything nested in it) changes. Returns a version counter. */
export function useYObserve(type: Y.AbstractType<any> | null | undefined): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!type) return;
    const bump = () => setVersion((v) => v + 1);
    type.observeDeep(bump);
    // The document may have arrived after the page was first drawn and before this started to listen. Without another
    // look a deck would stay empty on the screen until the next edit.
    bump();
    return () => type.unobserveDeep(bump);
  }, [type]);
  return version;
}

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/**
 * The live-editing address as this browser can reach it. The server is often configured with "localhost", which is
 * right on the machine that runs it and wrong on a phone or another computer, where localhost is that device
 * itself. Someone who reached this page by another name reaches the live connection by that same name.
 */
export function reachable(wsUrl: string, page: Pick<Location, "hostname" | "protocol"> = window.location): string | null {
  try {
    const url = new URL(wsUrl);
    if (LOOPBACK.test(url.hostname) && !LOOPBACK.test(page.hostname)) url.hostname = page.hostname;
    // A page served over https may not open an unencrypted connection.
    if (page.protocol === "https:" || url.protocol === "https:") url.protocol = "wss:";
    else if (url.protocol === "http:") url.protocol = "ws:";
    return /^wss?:$/.test(url.protocol) ? url.toString().replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}

/**
 * Where a file can be reached live: at the address the server is set to, and at that of this page, where the web app
 * carries the connection itself (see live.cjs). The second one works also when the first is wrong or out of reach.
 */
export function linesTo(wsUrl: string, page: Pick<Location, "hostname" | "protocol" | "host"> = window.location): string[] {
  const own = `${page.protocol === "https:" ? "wss:" : "ws:"}//${page.host}/ws`;
  const set = reachable(wsUrl, page);
  return set && set !== own ? [set, own] : [own];
}

/** A document to look at only, such as an earlier version: connected to nothing, with nobody else in it. */
export function frozenCollab(fileId: string, kind: FileKind, doc: Y.Doc): Collab {
  const nobody = "A document that is only looked at has no connection";
  return {
    fileId,
    file: { id: fileId, name: "", kind } as FileMeta,
    doc,
    awareness: new Awareness(doc),
    role: "viewer",
    readOnly: true,
    canComment: false,
    user: { id: null, name: "", color: "#888888" },
    get provider(): never {
      throw new Error(nobody);
    },
    get live(): never {
      throw new Error(nobody);
    },
  };
}

/**
 * Opens a file's shared document outside any page, for a background task: the same ticket and connection an editor
 * uses, resolved once the first sync is done. `close` lets go of it. Rejects when the file cannot be opened.
 */
export async function openCollab(fileId: string, timeoutMs = 20_000): Promise<{ collab: Collab; close: () => void }> {
  const ticket = await getTicket(fileId);
  const live = new LiveDoc(fileId, ticket);
  // Nobody looks at this copy, so it does not show up as one more person in the file.
  live.provider.awareness.setLocalState(null);
  // Edits that have not arrived yet get time to, and are kept in this browser when they do not.
  const close = () => live.release(BACKGROUND_LINGER_MS);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The file could not be opened in the background.")), timeoutMs);
      live.provider.on("sync", (synced: boolean) => {
        if (!synced) return;
        clearTimeout(timer);
        resolve();
      });
      live.onEnd = () => {
        clearTimeout(timer);
        reject(new Error("The file was replaced while it opened. Try again."));
      };
      live.connect();
    });
  } catch (err) {
    close();
    throw err;
  }
  return { collab: collabOf(live, fileId, ticket), close };
}
