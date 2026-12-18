import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { MESSAGE_SYNC, type Room, type SyncConnection } from "../src/sync";

/** Minimal in-memory stand-in for a y-websocket client, for tests. */
export class WebsocketLike {
  doc = new Y.Doc();
  private conn: SyncConnection;

  constructor(private room: Room, canWrite: boolean) {
    this.conn = { send: (data) => this.onMessage(data), close: () => {} };
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === this) return;
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MESSAGE_SYNC);
      syncProtocol.writeUpdate(enc, update);
      room.receive(this.conn, encoding.toUint8Array(enc));
    });
    room.connect(this.conn, canWrite);
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(enc, this.doc);
    room.receive(this.conn, encoding.toUint8Array(enc));
  }

  private onMessage(data: Uint8Array) {
    const decoder = decoding.createDecoder(data);
    if (decoding.readVarUint(decoder) !== MESSAGE_SYNC) return;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MESSAGE_SYNC);
    syncProtocol.readSyncMessage(decoder, enc, this.doc, this);
    if (encoding.length(enc) > 1) this.room.receive(this.conn, encoding.toUint8Array(enc));
  }
}
