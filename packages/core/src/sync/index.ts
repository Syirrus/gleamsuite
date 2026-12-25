/**
 * Transport-agnostic CRDT sync engine.
 *
 * A `Room` owns one Yjs document plus its awareness (presence) state and speaks
 * the standard y-protocols wire format, so any y-websocket compatible client
 * can connect. The host process supplies connections (anything with `send` and
 * `close`) and decides per connection whether it may write.
 */
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";

export const MESSAGE_SYNC = 0;
export const MESSAGE_AWARENESS = 1;
export const MESSAGE_AUTH = 2;
export const MESSAGE_QUERY_AWARENESS = 3;
/**
 * Not part of y-protocols. A client sends it with a number after its edits; the server sends the same number back
 * once everything that client sent before it is stored. Until then the client treats those edits as not saved.
 */
export const MESSAGE_SAVED = 4;

/**
 * Not part of y-protocols either. The server sends an update that it made for this person with this in front, so that
 * their editor can take it for their own and undo it. The same update follows as everyone gets it, which then changes
 * nothing; clients that do not know this message have it from there.
 */
export const MESSAGE_YOURS = 5;
/** What an editor applies such an update as, for its undo to go by. */
export const ASSISTANT_ORIGIN = "gs-assistant";

/** Close codes the web client reacts to. */
export const CLOSE_RELOAD = 4001; // document was replaced (version restore): discard local state
const MAX_AWARENESS_BYTES = 16 * 1024;
const MAX_CLIENTS_PER_CONN = 4;
export const CLOSE_UNAUTHORIZED = 4003; // ticket missing, invalid or expired

export interface SyncConnection {
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
}

interface ConnState {
  canWrite: boolean;
  /** Awareness client ids announced over this connection. */
  clients: Set<number>;
  /** Who the server knows this connection as; written over the name a client sends with its presence. */
  user?: unknown;
}

export interface RoomEvents {
  /** A document update that originated on this instance (not from `applyRemoteUpdate`). */
  onLocalUpdate?(update: Uint8Array): void;
  /** An awareness update that originated on this instance. */
  onLocalAwareness?(update: Uint8Array): void;
  /** Any change to the document, local or remote. Use to schedule persistence. */
  onChange?(): void;
  /** A client asked to hear when its edits so far are stored. Answer with `takeMarks` and `confirm`. */
  onMark?(soon: boolean): void;
  /** The last connection left. */
  onEmpty?(): void;
}

const REMOTE = Symbol("remote");

export class Room {
  readonly doc: Y.Doc;
  readonly awareness: awarenessProtocol.Awareness;
  private conns = new Map<SyncConnection, ConnState>();
  /** Per connection, the latest number it wants confirmed. */
  private marks = new Map<SyncConnection, number>();

  constructor(
    readonly name: string,
    initialState: Uint8Array | null,
    private events: RoomEvents = {},
  ) {
    this.doc = new Y.Doc({ gc: true });
    if (initialState && initialState.length > 0) Y.applyUpdate(this.doc, initialState, REMOTE);
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.awareness.setLocalState(null);

    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MESSAGE_SYNC);
      syncProtocol.writeUpdate(enc, update);
      const message = encoding.toUint8Array(enc);
      for (const conn of this.conns.keys()) if (conn !== origin) conn.send(message);
      if (origin !== REMOTE) this.events.onLocalUpdate?.(update);
      this.events.onChange?.();
    });

    this.awareness.on(
      "update",
      ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        const changed = added.concat(updated, removed);
        const state = origin instanceof Object ? this.conns.get(origin as SyncConnection) : undefined;
        if (state) {
          for (const id of added) state.clients.add(id);
          for (const id of removed) state.clients.delete(id);
        }
        const update = awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed);
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(enc, update);
        const message = encoding.toUint8Array(enc);
        for (const conn of this.conns.keys()) conn.send(message);
        if (origin !== REMOTE) this.events.onLocalAwareness?.(update);
      },
    );
  }

  get size(): number {
    return this.conns.size;
  }

  /** Registers a connection and sends it the opening handshake. */
  connect(conn: SyncConnection, canWrite: boolean, user?: unknown): void {
    this.conns.set(conn, { canWrite, clients: new Set(), user });

    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(enc, this.doc);
    conn.send(encoding.toUint8Array(enc));

    const states = this.awareness.getStates();
    if (states.size > 0) {
      const aw = encoding.createEncoder();
      encoding.writeVarUint(aw, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        aw,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, Array.from(states.keys())),
      );
      conn.send(encoding.toUint8Array(aw));
    }
  }

  /** Handles one binary message from a client. */
  receive(conn: SyncConnection, data: Uint8Array): void {
    const state = this.conns.get(conn);
    if (!state) return;
    const decoder = decoding.createDecoder(data);
    const type = decoding.readVarUint(decoder);

    if (type === MESSAGE_SYNC) {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MESSAGE_SYNC);
      if (state.canWrite) {
        syncProtocol.readSyncMessage(decoder, enc, this.doc, conn);
      } else {
        // Read-only connections may ask for state but never apply changes.
        const sub = decoding.readVarUint(decoder);
        if (sub === syncProtocol.messageYjsSyncStep1) {
          syncProtocol.readSyncStep1(decoder, enc, this.doc);
        }
      }
      if (encoding.length(enc) > 1) conn.send(encoding.toUint8Array(enc));
    } else if (type === MESSAGE_AWARENESS) {
      const update = this.ownAwareness(conn, state, decoding.readVarUint8Array(decoder));
      if (update) awarenessProtocol.applyAwarenessUpdate(this.awareness, update, conn);
    } else if (type === MESSAGE_QUERY_AWARENESS) {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        enc,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, Array.from(this.awareness.getStates().keys())),
      );
      conn.send(encoding.toUint8Array(enc));
    } else if (type === MESSAGE_SAVED && state.canWrite) {
      this.marks.set(conn, decoding.readVarUint(decoder));
      // One more number after it: the person waits for this, as when they ask the assistant about what they just wrote.
      this.events.onMark?.(decoding.hasContent(decoder));
    }
  }

  /** The numbers waiting to be confirmed. Take them together with the state to store, then `confirm` them. */
  takeMarks(): Map<SyncConnection, number> {
    const taken = this.marks;
    this.marks = new Map();
    return taken;
  }

  /** Puts numbers back after storing failed, except where the client has sent a later one since. */
  returnMarks(marks: Map<SyncConnection, number>): void {
    for (const [conn, mark] of marks) if (this.conns.has(conn) && !this.marks.has(conn)) this.marks.set(conn, mark);
  }

  /** Tells clients that everything they sent before these numbers is stored. */
  confirm(marks: Map<SyncConnection, number>): void {
    for (const [conn, mark] of marks) {
      if (!this.conns.has(conn)) continue;
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MESSAGE_SAVED);
      encoding.writeVarUint(enc, mark);
      conn.send(encoding.toUint8Array(enc));
    }
  }

  /**
   * Presence sent by a client, limited to what is its own: small, about a few client ids of this connection only,
   * and carrying the identity the server knows it by instead of whatever name it sent. Null drops the message.
   */
  private ownAwareness(conn: SyncConnection, state: { clients: Set<number>; user?: unknown }, update: Uint8Array): Uint8Array | null {
    if (update.byteLength > MAX_AWARENESS_BYTES) return null;
    const decoder = decoding.createDecoder(update);
    const out = encoding.createEncoder();
    const count = decoding.readVarUint(decoder);
    if (count > MAX_CLIENTS_PER_CONN) return null;
    encoding.writeVarUint(out, count);
    const fresh = new Set<number>();
    for (let i = 0; i < count; i++) {
      const clientId = decoding.readVarUint(decoder);
      const clock = decoding.readVarUint(decoder);
      const parsed: unknown = JSON.parse(decoding.readVarString(decoder));
      if (!state.clients.has(clientId)) {
        for (const [other, s] of this.conns) if (other !== conn && s.clients.has(clientId)) return null;
        fresh.add(clientId);
      }
      if (parsed !== null && typeof parsed === "object" && state.user !== undefined) (parsed as { user?: unknown }).user = state.user;
      encoding.writeVarUint(out, clientId);
      encoding.writeVarUint(out, clock);
      encoding.writeVarString(out, JSON.stringify(parsed));
    }
    if (state.clients.size + fresh.size > MAX_CLIENTS_PER_CONN) return null;
    return encoding.toUint8Array(out);
  }

  disconnect(conn: SyncConnection): void {
    const state = this.conns.get(conn);
    if (!state) return;
    this.conns.delete(conn);
    this.marks.delete(conn);
    if (state.clients.size > 0) {
      awarenessProtocol.removeAwarenessStates(this.awareness, Array.from(state.clients), null);
    }
    if (this.conns.size === 0) this.events.onEmpty?.();
  }

  /** Makes a change that the server worked out for someone: theirs in the editors `isTheirs` picks. */
  applyFor(isTheirs: (user: unknown) => boolean, update: Uint8Array, remote = false): void {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MESSAGE_YOURS);
    encoding.writeVarUint8Array(enc, update);
    const message = encoding.toUint8Array(enc);
    for (const [conn, state] of this.conns) if (state.canWrite && isTheirs(state.user)) conn.send(message);
    Y.applyUpdate(this.doc, update, remote ? REMOTE : undefined);
  }

  /** Applies an update produced by another server instance. */
  applyRemoteUpdate(update: Uint8Array): void {
    Y.applyUpdate(this.doc, update, REMOTE);
  }

  applyRemoteAwareness(update: Uint8Array): void {
    awarenessProtocol.applyAwarenessUpdate(this.awareness, update, REMOTE);
  }

  encodeState(): Uint8Array {
    return Y.encodeStateAsUpdate(this.doc);
  }

  /** Disconnects everyone, e.g. after the stored document was replaced. */
  closeAll(code: number, reason: string): void {
    for (const conn of Array.from(this.conns.keys())) {
      try {
        conn.close(code, reason);
      } catch {}
      this.disconnect(conn);
    }
  }

  destroy(): void {
    this.awareness.destroy();
    this.doc.destroy();
  }
}
