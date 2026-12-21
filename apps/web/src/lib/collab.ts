"use client";
import { useEffect, useState } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import type { Awareness } from "y-protocols/awareness";
import { canComment, canEdit, type Collaborator, type FileMeta, type Role } from "@gleamsuite/core";
import { api, ApiError } from "./api";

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
}

export interface CollabState {
  collab: Collab | null;
  /** True once the first full sync with the server finished. */
  synced: boolean;
  connected: boolean;
  error: { status: number; message: string } | null;
}

interface Ticket {
  ticket: string;
  wsUrl: string;
  role: Role;
  user: Collaborator;
  file: FileMeta;
}

/**
 * Opens the shared Yjs document for a file. Fetches a short-lived ticket,
 * connects over WebSocket and publishes the user's identity for presence.
 */
export function useCollab(fileId: string): CollabState {
  const [state, setState] = useState<CollabState>({ collab: null, synced: false, connected: false, error: null });

  useEffect(() => {
    let cancelled = false;
    let provider: WebsocketProvider | null = null;
    const doc = new Y.Doc();

    (async () => {
      let ticket: Ticket;
      try {
        ticket = await api<Ticket>(`/files/${fileId}/ticket`, { method: "POST" });
      } catch (err) {
        if (cancelled) return;
        const status = err instanceof ApiError ? err.status : 500;
        if (status === 401) {
          window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
          return;
        }
        setState((s) => ({ ...s, error: { status, message: err instanceof Error ? err.message : "Failed to open file" } }));
        return;
      }
      if (cancelled) return;

      provider = new WebsocketProvider(reachable(ticket.wsUrl), fileId, doc, { params: { ticket: ticket.ticket } });
      provider.awareness.setLocalStateField("user", ticket.user);
      provider.on("sync", (synced: boolean) => {
        if (synced) setState((s) => ({ ...s, synced: true }));
      });
      provider.on("status", ({ status }: { status: string }) => {
        setState((s) => ({ ...s, connected: status === "connected" }));
      });
      provider.on("connection-close", (event: CloseEvent | null) => {
        // 4001: the document was replaced by a restored version. 4003: ticket expired.
        // Either way the local copy must not be merged back, so start over.
        if (event && (event.code === 4001 || event.code === 4003)) {
          provider?.disconnect();
          window.location.reload();
        }
      });

      setState({
        collab: {
          fileId,
          file: ticket.file,
          doc,
          provider,
          awareness: provider.awareness,
          role: ticket.role,
          readOnly: !canEdit(ticket.role),
          canComment: canComment(ticket.role),
          user: ticket.user,
        },
        synced: false,
        connected: false,
        error: null,
      });
    })();

    return () => {
      cancelled = true;
      provider?.destroy();
      doc.destroy();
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
export function reachable(wsUrl: string, page: Pick<Location, "hostname" | "protocol"> = window.location): string {
  try {
    const url = new URL(wsUrl);
    if (LOOPBACK.test(url.hostname) && !LOOPBACK.test(page.hostname)) url.hostname = page.hostname;
    // A page served over https may not open an unencrypted connection.
    if (page.protocol === "https:" && url.protocol === "ws:") url.protocol = "wss:";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return wsUrl;
  }
}

/**
 * Opens a file's shared document outside any page, for a background task: the same ticket and connection an editor
 * uses, resolved once the first sync is done. `close` lets go of it. Rejects when the file cannot be opened.
 */
export async function openCollab(fileId: string, timeoutMs = 20_000): Promise<{ collab: Collab; close: () => void }> {
  const ticket = await api<Ticket>(`/files/${fileId}/ticket`, { method: "POST" });
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(reachable(ticket.wsUrl), fileId, doc, { params: { ticket: ticket.ticket } });
  // Nobody looks at this copy, so it does not show up as one more person in the file.
  provider.awareness.setLocalState(null);
  const close = () => {
    provider.destroy();
    doc.destroy();
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The file could not be opened in the background.")), timeoutMs);
      provider.on("sync", (synced: boolean) => {
        if (!synced) return;
        clearTimeout(timer);
        resolve();
      });
      provider.on("connection-close", (event: CloseEvent | null) => {
        if (event && (event.code === 4001 || event.code === 4003)) {
          clearTimeout(timer);
          reject(new Error("The file was replaced while it opened. Try again."));
        }
      });
    });
  } catch (err) {
    close();
    throw err;
  }
  return {
    collab: {
      fileId,
      file: ticket.file,
      doc,
      provider,
      awareness: provider.awareness,
      role: ticket.role,
      readOnly: !canEdit(ticket.role),
      canComment: canComment(ticket.role),
      user: ticket.user,
    },
    close,
  };
}
