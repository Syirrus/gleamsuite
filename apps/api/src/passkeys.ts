import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { deviceOf } from "@gleamsuite/core";
import { config } from "./config";
import { db } from "./db";
import { workspaceName } from "./mail";
import { HttpError, sha256 } from "./util";

/*
 * Passkeys: Face ID, a finger, or the code of the device. The device keeps the secret half and signs a question with
 * it; the face or finger never leaves it. A passkey belongs to one address, the one in PUBLIC_WEB_URL: a page that only
 * looks like GleamSuite gets nothing out of it.
 */

/** What a question to a device is for. The answer to one is of no use for another. */
export type Purpose = "new" | "signin" | "unlock" | "confirm";
const FOR = "3 minutes";
const MOST = 20;

/** The address that passkeys belong to. */
export const home = () => {
  const url = new URL(config.publicWebUrl);
  return { origin: url.origin, name: url.hostname };
};

const REFUSED = "That passkey could not be checked. Try again, or use your password.";

async function remember(challenge: string, purpose: Purpose, session: string | null): Promise<void> {
  await db.query("delete from auth_challenges where expires_at < now()");
  await db.query("insert into auth_challenges (hash, purpose, session_id, expires_at) values ($1, $2, $3, now() + $4::interval)", [sha256(challenge), purpose, session, FOR]);
}

/** Takes the question an answer is for. Each is good for one answer, from the device that was asked. */
async function asked(clientData: string, purpose: Purpose, session: string | null): Promise<string> {
  let challenge: unknown;
  try {
    challenge = (JSON.parse(Buffer.from(clientData, "base64url").toString("utf8")) as { challenge?: unknown }).challenge;
  } catch {
    /* no answer of a browser */
  }
  if (typeof challenge !== "string" || !challenge) throw new HttpError(400, REFUSED);
  const rows = await db.query("delete from auth_challenges where hash = $1 and purpose = $2 and session_id is not distinct from $3 and expires_at > now() returning hash", [sha256(challenge), purpose, session]);
  if (!rows.length) throw new HttpError(400, "That took too long. Try again.");
  return challenge;
}

const keysOf = (userId: string) => db.query<{ id: string; transports: string[] }>("select id, transports from passkeys where user_id = $1 order by created_at", [userId]);

export async function offerPasskey(user: { id: string; email: string; name: string }, session: string) {
  const mine = await keysOf(user.id);
  if (mine.length >= MOST) throw new HttpError(400, `You have ${MOST} passkeys already. Remove one you do not use any more.`);
  const options = await generateRegistrationOptions({
    rpName: await workspaceName(), rpID: home().name, userName: user.email, userDisplayName: user.name, userID: new Uint8Array(Buffer.from(user.id)),
    attestationType: "none", excludeCredentials: mine, authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await remember(options.challenge, "new", session);
  return options;
}

export async function savePasskey(userId: string, session: string, answer: RegistrationResponseJSON, agent: string): Promise<string> {
  const { origin, name } = home();
  const expectedChallenge = await asked(answer.response.clientDataJSON, "new", session);
  const { verified, registrationInfo } = await verifyRegistrationResponse({ response: answer, expectedChallenge, expectedOrigin: origin, expectedRPID: name, requireUserVerification: true }).catch(() => {
    throw new HttpError(400, "The passkey could not be checked. Try again.");
  });
  if (!verified) throw new HttpError(400, "The passkey could not be checked. Try again.");
  const { credential, credentialBackedUp } = registrationInfo;
  const rows = await db.query(
    `insert into passkeys (id, user_id, public_key, counter, transports, name, synced) values ($1, $2, $3, $4, $5::jsonb, $6, $7) on conflict (id) do nothing returning id`,
    [credential.id, userId, Buffer.from(credential.publicKey).toString("base64url"), credential.counter, JSON.stringify(credential.transports ?? []), deviceOf(agent).name, credentialBackedUp],
  );
  if (!rows.length) throw new HttpError(409, "This passkey is in use already");
  return credential.id;
}

/** Asks for a passkey: any of the person's own when it is known who they are, or whichever they pick. */
export async function askPasskey(purpose: Exclude<Purpose, "new">, session: string | null, userId: string | null) {
  const mine = userId ? await keysOf(userId) : [];
  if (userId && !mine.length) throw new HttpError(404, "You have no passkey yet");
  const options = await generateAuthenticationOptions({ rpID: home().name, userVerification: "required", allowCredentials: mine });
  await remember(options.challenge, purpose, session);
  return options;
}

/** Checks the answer, and says whose passkey it was. With `userId`, only theirs will do. */
export async function checkPasskey(purpose: Exclude<Purpose, "new">, session: string | null, userId: string | null, answer: AuthenticationResponseJSON): Promise<string> {
  const { origin, name } = home();
  const expectedChallenge = await asked(answer.response.clientDataJSON, purpose, session);
  const [key] = await db.query<{ id: string; user_id: string; public_key: string; counter: string | number; transports: string[] }>("select * from passkeys where id = $1", [answer.id]);
  if (!key) throw new HttpError(401, "This passkey is not known here. It may have been removed.");
  if (userId && key.user_id !== userId) throw new HttpError(401, "This passkey belongs to someone else");
  const { verified, authenticationInfo } = await verifyAuthenticationResponse({
    response: answer, expectedChallenge, expectedOrigin: origin, expectedRPID: name, requireUserVerification: true,
    credential: { id: key.id, publicKey: new Uint8Array(Buffer.from(key.public_key, "base64url")), counter: Number(key.counter), transports: key.transports },
  }).catch(() => {
    throw new HttpError(401, REFUSED);
  });
  if (!verified) throw new HttpError(401, REFUSED);
  await db.query("update passkeys set counter = $2, synced = $3, used_at = now() where id = $1", [key.id, authenticationInfo.newCounter, authenticationInfo.credentialBackedUp]);
  return key.user_id;
}
