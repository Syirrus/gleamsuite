"use client";
import * as React from "react";
import { WebAuthnAbortService, WebAuthnError, browserSupportsWebAuthn, startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { unlockWay } from "@gleamsuite/core";
import { api } from "./api";

/*
 * Face ID and the like, from the browser. The server asks a question, the device signs it once it has seen its person.
 */

const HERE = "gleamsuite.passkey";
/** This device has shown that it holds a passkey of the person, so it can be asked without a tap. */
export const passkeyHere = () => {
  try {
    return localStorage.getItem(HERE) === "yes";
  } catch {
    return false;
  }
};
export const keepPasskeyHere = (yes: boolean) => {
  try {
    if (yes) localStorage.setItem(HERE, "yes");
    else localStorage.removeItem(HERE);
  } catch {
    /* private mode */
  }
};

/** Whether passkeys work at this address. They belong to the one the server knows as its own. */
export const canPasskey = (origin: string) => window.isSecureContext && browserSupportsWebAuthn() && window.location.origin === origin;

/** Why they do not work here although there are some, when it is the address: said, or it looks as if they were broken. */
export const wrongAddress = (origin: string, name: string): string | null =>
  window.location.origin === origin ? null : `${name === "a passkey" ? "A passkey" : name} works only at ${origin}, the address in PUBLIC_WEB_URL on your server. This is ${window.location.origin}.`;

const FIRST = { name: "Face ID", by: "face" } as const;
let way: ReturnType<typeof unlockWay> | null = null;
/** What this device calls it. */
export const useWay = () => React.useSyncExternalStore(() => () => {}, () => (way ??= unlockWay(navigator.userAgent, navigator.maxTouchPoints, Math.max(window.screen.width, window.screen.height))), () => FIRST);

/** Closed by the person, or not allowed without a tap: nothing to complain about. */
export const isNo = (err: unknown) => err instanceof Error && ["NotAllowedError", "AbortError"].includes(err.name) && !(err instanceof WebAuthnError && err.code === "ERROR_CEREMONY_ABORTED");
export const wasDropped = (err: unknown) => err instanceof WebAuthnError && err.code === "ERROR_CEREMONY_ABORTED";

/** Asks the device for a passkey and hands the answer to `use`. */
export async function withPasskey<T>(to: "signin" | "unlock" | "confirm", use: (passkey: object) => Promise<T>, o: { autofill?: boolean } = {}): Promise<T> {
  const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>("/auth/passkeys/ask", { body: { to } });
  const passkey = await startAuthentication({ optionsJSON, useBrowserAutofill: o.autofill });
  const done = await use(passkey);
  keepPasskeyHere(true);
  return done;
}

/** Makes a passkey on this device. One it already has, from another device of the person for example, is as good. */
export async function makePasskey(): Promise<void> {
  const optionsJSON = await api<PublicKeyCredentialCreationOptionsJSON>("/auth/passkeys/new", { body: {} });
  try {
    await api("/auth/passkeys", { body: { passkey: await startRegistration({ optionsJSON }) } });
  } catch (err) {
    if (!(err instanceof Error && err.name === "InvalidStateError")) throw err;
  }
  keepPasskeyHere(true);
}

export const stopAsking = () => WebAuthnAbortService.cancelCeremony();
