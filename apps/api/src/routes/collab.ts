import type { FastifyInstance } from "fastify";
import { canEdit, colorFor, isEditorKind, type Collaborator, type Role } from "@gleamsuite/core";
import { CLOSE_UNAUTHORIZED, CLOSE_RELOAD, type SyncConnection } from "@gleamsuite/core/sync";
import { getCtx, holdLine, standsStill } from "../auth";
import { liveRole, requireAccess, toMeta } from "../access";
import { config } from "../config";
import { currentEpoch, getRoom, noteEditor, receive } from "../rooms";
import { HttpError, id, sign, verify } from "../util";

interface Ticket {
  fileId: string;
  role: Role;
  userId: string | null;
  /** The device it was given to: signed out or locked, its connections end. */
  session?: string;
  /** The share links this browser had unlocked, so access can be checked again without its cookies. */
  linkIds: string[];
  /** Who this is, as other people see them. Set here, never taken from the client. */
  user: Collaborator;
  epoch: number;
  exp: number;
}

const TICKET_TTL_MS = 12 * 60 * 60 * 1000;
/** How often an open connection's access is looked up again. */
const RECHECK_MS = 60_000;
/** The same for the device itself: whether it was signed out or has locked. */
const SESSION_CHECK_MS = 15_000;
/** Per connection, in any ten seconds. Far above what editing produces. */
const MAX_MESSAGES = 4000;
const MAX_BYTES = 48 * 1024 * 1024;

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
    const ticket: Ticket = {
      fileId, role, userId: ctx.user?.id ?? null, ...(ctx.session ? { session: ctx.session } : {}), linkIds: ctx.linkIds.slice(0, 50), user,
      epoch: await currentEpoch(fileId), exp: Date.now() + TICKET_TTL_MS,
    };
    // The epoch tells a client that was away whether its copy still belongs to this document, or to one since replaced.
    return { ticket: sign(ticket), epoch: ticket.epoch, wsUrl: config.publicWsUrl, role, user, file: toMeta(file, role) };
  });

  app.get("/ws/:fileId", { websocket: true }, (socket, req) => {
    const { fileId } = req.params as { fileId: string };
    const ticket = verify<Ticket>((req.query as { ticket?: string }).ticket);
    if (!ticket || ticket.fileId !== fileId) {
      socket.close(CLOSE_UNAUTHORIZED, "invalid ticket");
      return;
    }
    let writable = false;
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
    let windowStart = Date.now();
    let messages = 0;
    let volume = 0;

    socket.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
      const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? Buffer.from(data) : data;
      const message = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const now = Date.now();
      if (now - windowStart > 10_000) [windowStart, messages, volume] = [now, 0, 0];
      messages++;
      volume += message.byteLength;
      if (messages > MAX_MESSAGES || volume > MAX_BYTES || (queue && queue.length >= 200)) {
        socket.close(1008, "too much traffic");
        return;
      }
      if (queue) queue.push(message);
      else {
        try {
          if (room) receive(room, conn, message, ticket.userId);
          if (writable) noteEditor(fileId, ticket.userId);
        } catch {
          socket.close(1003, "bad message");
        }
      }
    });

    const alive = setInterval(() => {
      if (socket.readyState === socket.OPEN) socket.ping();
    }, 30_000);

    // Access can be taken away while the document is open: look it up again every minute.
    const mayBeHere = async () => (!ticket.session || (await standsStill(ticket.session)) ? liveRole(ticket.userId, ticket.linkIds ?? [], fileId) : null);
    const letGo = holdLine(ticket.session, () => socket.close(CLOSE_UNAUTHORIZED, "signed out or locked"));
    // Signed out or locked on another server, or locked by itself after a while.
    const session = ticket.session;
    const guard = session && setInterval(() => void standsStill(session).then((ok) => ok || socket.close(CLOSE_UNAUTHORIZED, "signed out or locked"), () => {}), SESSION_CHECK_MS);
    const recheck = setInterval(() => {
      void mayBeHere()
        .then((role) => {
          if (closed) return;
          if (!role) socket.close(CLOSE_UNAUTHORIZED, "access removed");
          // A changed role takes effect by reloading with a fresh ticket.
          else if (canEdit(role) !== writable) socket.close(CLOSE_RELOAD, "access changed");
        })
        .catch(() => {});
    }, RECHECK_MS);

    socket.on("close", () => {
      closed = true;
      clearInterval(alive);
      clearInterval(recheck);
      if (guard) clearInterval(guard);
      letGo();
      room?.room.disconnect(conn);
    });
    socket.on("error", () => socket.terminate());

    void (async () => {
      try {
        // The ticket says who this is; what they may do is looked up now, so a kept ticket stops working with the access.
        const role = await mayBeHere();
        if (closed) return;
        if (!role) return socket.close(CLOSE_UNAUTHORIZED, "access removed");
        writable = canEdit(role);
        room = await getRoom(fileId);
        if (closed) return;
        if (!room) return socket.close(CLOSE_UNAUTHORIZED, "file not found");
        // A stale ticket means the document was replaced after this client loaded it.
        if (room.epoch !== ticket.epoch) return socket.close(CLOSE_RELOAD, "document replaced");
        room.room.connect(conn, writable, ticket.user);
        const pending = queue ?? [];
        queue = null;
        for (const message of pending) receive(room, conn, message, ticket.userId);
      } catch (err) {
        req.log.error(err);
        socket.close(1011, "server error");
      }
    })();
  });
}
