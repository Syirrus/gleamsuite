import { generateVAPIDKeys, sendNotification } from "web-push";
import { PLAIN_NEWS } from "@gleamsuite/core";
import { db, getSetting } from "./db";
import { HttpError, decrypt, encrypt, id, sha256 } from "./util";

/*
 * Notifications on people's own devices. The server makes its own keys, so nothing has to be set up. A message goes
 * through the service of whoever made the browser (Apple, Google, Mozilla, Microsoft), encrypted for the device: they
 * learn that and when something was sent, not what.
 */

/** Whom a push service may write to about this software. The project, never this server. */
const CONTACT = "https://gleamsuite.cloud";
/** The only places a message is ever sent to: an address comes from a browser, and could lead anywhere otherwise. */
const SERVICES = [/^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /^web\.push\.apple\.com$/, /^(updates\.)?push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];
/** A phone that is off gets it when it is back within this time. Later it is no news any more. */
const KEEP_S = 12 * 3600;

export interface PushAddress {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
export interface PushMessage {
  title: string;
  body: string;
  /** The page of the app that a tap opens. */
  url: string;
  /** A later message about the same thing takes the place of this one. */
  about: string;
  /** How many chats have something new, for the app's icon. */
  count: number;
}

/** How a message leaves the server; a test puts its own in place. */
export const post = { send: (to: PushAddress, text: string, o: Parameters<typeof sendNotification>[2]): Promise<unknown> => sendNotification(to, text, o) };

let made: { publicKey: string; privateKey: string } | null = null;
/** The server's own keys, made the first time they are needed. */
export async function pushKeys(): Promise<{ publicKey: string; privateKey: string }> {
  if (made) return made;
  for (let tries = 0; ; tries++) {
    const kept = await getSetting<{ publicKey: string; privateEnc: string }>("push_keys");
    const privateKey = kept && decrypt(kept.privateEnc);
    if (kept && privateKey) return (made = { publicKey: kept.publicKey, privateKey });
    if (tries) throw new Error("The keys for notifications could not be kept");
    // With another APP_SECRET neither the keys nor the addresses can be read any more: the devices sign up again by themselves.
    if (kept) {
      await db.query("delete from settings where key = 'push_keys' and value = $1::jsonb", [JSON.stringify(kept)]);
      await db.query("delete from push_devices");
    }
    const keys = generateVAPIDKeys();
    // Two servers may start at once: the first one's keys are everybody's.
    await db.query("insert into settings (key, value) values ('push_keys', $1::jsonb) on conflict (key) do nothing", [JSON.stringify({ publicKey: keys.publicKey, privateEnc: encrypt(keys.privateKey) })]);
  }
}
/** For tests: as after a start. */
export const forgetKeys = () => void (made = null);

export function isPushService(address: string): boolean {
  try {
    const url = new URL(address);
    return url.protocol === "https:" && !url.port && !url.username && !url.password && SERVICES.some((s) => s.test(url.hostname));
  } catch {
    return false;
  }
}

/** This device gets notifications from now on. An address belongs to one device, whoever used it before. */
export async function addPushDevice(userId: string, session: string, to: PushAddress, detail?: boolean): Promise<void> {
  if (!isPushService(to.endpoint)) throw new HttpError(400, "This browser's notification service is not one GleamSuite knows");
  const hash = sha256(to.endpoint);
  await db.tx(async (query) => {
    await query("delete from push_devices where address_hash = $1 and session_id <> $2", [hash, session]);
    await query(
      `insert into push_devices (id, session_id, user_id, address_hash, address, detail) values ($1, $2, $3, $4, $5, coalesce($6, false))
       on conflict (session_id) do update set address_hash = excluded.address_hash, address = excluded.address, detail = coalesce($6, push_devices.detail)`,
      [id(), session, userId, hash, encrypt(JSON.stringify({ endpoint: to.endpoint, keys: to.keys })), detail ?? null],
    );
  });
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends one message to one device. False when the device does not take messages any more, which also forgets it. Throws
 * when it could not be delivered for now, and keeps why.
 */
export async function sendPush(device: { id: string; address: string }, message: PushMessage): Promise<boolean> {
  const plain = decrypt(device.address);
  const forget = async () => (await db.query("delete from push_devices where id = $1 and address = $2", [device.id, device.address]), false);
  if (!plain) return forget();
  const to = JSON.parse(plain) as PushAddress;
  if (!isPushService(to.endpoint)) return forget();
  const keys = await pushKeys();
  const note = (problem: string | null) => db.query("update push_devices set problem = $2 where id = $1 and problem is distinct from $2", [device.id, problem]);
  for (let tries = 0; ; tries++) {
    try {
      await post.send(to, JSON.stringify(message), {
        vapidDetails: { subject: CONTACT, ...keys }, TTL: KEEP_S, urgency: "high", topic: sha256(message.about).slice(0, 32), timeout: 10_000,
      });
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) return forget();
      if ((status !== undefined && status < 500 && status !== 429) || tries >= 2) {
        // Kept for the person: otherwise only the server's log would know why nothing comes.
        await note(status === undefined ? "away" : String(status));
        throw err;
      }
      await pause(1_000 * 4 ** tries);
      continue;
    }
    await note(null);
    return true;
  }
}

/** Why a message did not get through, in words that say what to do. */
export const pushProblem = (problem: string): string =>
  problem === "away" ? "Your server could not reach the notification service. It needs a connection to the internet for this." : `The notification service did not take the message (${problem}). Check that your server's clock is right.`;

export const testMessage = (): PushMessage => ({ title: PLAIN_NEWS.test, body: "", url: "/m/settings/notifications", about: "test", count: 0 });
