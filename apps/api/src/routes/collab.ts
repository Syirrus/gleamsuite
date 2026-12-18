import type { FastifyInstance } from "fastify";
import { canEdit, colorFor, isEditorKind, type Collaborator, type Role } from "@gleamsuite/core";
import { CLOSE_UNAUTHORIZED, CLOSE_RELOAD, type SyncConnection } from "@gleamsuite/core/sync";
import { getCtx } from "../auth";
import { requireAccess, toMeta } from "../access";
import { config } from "../config";
import { currentEpoch, getRoom, noteEditor } from "../rooms";
import { HttpError, id, sign, verify } from "../util";

interface Ticket {
  fileId: string;
  role: Role;
  userId: string | null;
  epoch: number;
  exp: number;
}

const TICKET_TTL_MS = 12 * 60 * 60 * 1000;

export async function collabRoutes(app: FastifyInstance) {
  /** Issues a signed ticket for the WebSocket; the socket itself carries no cookies. */
  app.post("/api/files/:id/ticket", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { file, role } = await requireAccess(ctx, fileId, "viewer");
    if (!isEditorKind(file.kind)) throw new HttpError(400, "This file cannot be opened in an editor");
    if (file.trashed_at) throw new HttpError(404, "This file is in the trash");
    const user: Collaborator = ctx.user
      ? { id: ctx.user.id, name: ctx.user.name, color: ctx.user.color }
      : { id: null, name: "Guest", color: colorFor(id(4)) };
    const ticket: Ticket = { fileId, role, userId: ctx.user?.id ?? null, epoch: await currentEpoch(fileId), exp: Date.now() + TICKET_TTL_MS };
    return { ticket: sign(ticket), wsUrl: config.publicWsUrl, role, user, file: toMeta(file, role) };
  });

  app.get("/ws/:fileId", { websocket: true }, (socket, req) => {
    const { fileId } = req.params as { fileId: string };
    const ticket = verify<Ticket>((req.query as { ticket?: string }).ticket);
    if (!ticket || ticket.fileId !== fileId) {
      socket.close(CLOSE_UNAUTHORIZED, "invalid ticket");
      return;
    }
    const writable = canEdit(ticket.role);
    const conn: SyncConnection = {
      send: (data) => {
        if (socket.readyState === socket.OPEN) socket.send(data, { binary: true });
      },
      close: (code, reason) => socket.close(code, reason),
    };

    // Messages can arrive while the document is still loading from the database.
    let queue: Uint8Array[] | null = [];
    let room: Awaited<ReturnType<typeof getRoom>> = null;
    let closed = false;

    socket.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
      const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? Buffer.from(data) : data;
      const message = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (queue) queue.push(message);
      else {
        try {
          room?.room.receive(conn, message);
          if (writable) noteEditor(fileId, ticket.userId);
        } catch {
          socket.close(1003, "bad message");
        }
      }
    });

    const alive = setInterval(() => {
      if (socket.readyState === socket.OPEN) socket.ping();
    }, 30_000);

    socket.on("close", () => {
      closed = true;
      clearInterval(alive);
      room?.room.disconnect(conn);
    });
    socket.on("error", () => socket.terminate());

    void (async () => {
      try {
        room = await getRoom(fileId);
        if (closed) return;
        if (!room) return socket.close(CLOSE_UNAUTHORIZED, "file not found");
        // A stale ticket means the document was replaced after this client loaded it.
        if (room.epoch !== ticket.epoch) return socket.close(CLOSE_RELOAD, "document replaced");
        room.room.connect(conn, writable);
        const pending = queue ?? [];
        queue = null;
        for (const message of pending) room.room.receive(conn, message);
      } catch (err) {
        req.log.error(err);
        socket.close(1011, "server error");
      }
    })();
  });
}
