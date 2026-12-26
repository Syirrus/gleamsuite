import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ANONYMIZER_SETTINGS, HIDDEN_KINDS, MAX_HIDDEN_CHARS, MAX_HIDDEN_WORDS, type AnonymizerState, type HiddenList, type User } from "@gleamsuite/core";
import { requireUser } from "../auth";
import { isLocalEndpoint, resolveConfig } from "../aiConfig";
import { db } from "../db";
import { lookOf, readsHere } from "./ai";
import { anonymizerFor, fillWords, forgetFile, hiddenList, hideWords, lookedAt, showWord } from "../shield";

/*
 * A person's anonymizer: whether it is on, and the words on their list. Looking through a file is in ai.ts, beside
 * what reads files for the AI service. See ../shield.ts.
 */

async function stateOf(user: Pick<User, "id" | "name" | "isAdmin" | "prefs">): Promise<AnonymizerState> {
  const { config } = await resolveConfig(user);
  const outside = !!config && !isLocalEndpoint(config);
  return { ...anonymizerFor(user.prefs, outside), outside, reads: await readsHere(user), ...(await hiddenList(user.id)), own: user.name, admin: user.isAdmin };
}

export async function anonymizerRoutes(app: FastifyInstance) {
  app.get("/anonymizer", async (req) => {
    const user = await requireUser(req);
    // Not waited for: it is there when the list is opened the next time.
    void fillWords(user.id, lookOf).catch((err: unknown) => req.log.warn({ err }, "The words of files could not be found"));
    return stateOf(user);
  });

  /** On, off, or by itself: on where the AI service is outside the network. */
  app.put("/anonymizer", async (req) => {
    const user = await requireUser(req);
    const { set } = z.object({ set: z.enum(ANONYMIZER_SETTINGS) }).parse(req.body);
    const outside = !isLocalEndpoint((await resolveConfig(user)).config);
    const anonymizer = set === "auto" ? undefined : { on: set === "on", outside };
    if (anonymizer) await db.query("update users set prefs = prefs || $2::jsonb where id = $1", [user.id, JSON.stringify({ anonymizer })]);
    else await db.query("update users set prefs = prefs - 'anonymizer' where id = $1", [user.id]);
    return stateOf({ ...user, prefs: { ...user.prefs, anonymizer } });
  });

  app.post("/anonymizer/words", async (req): Promise<HiddenList> => {
    const user = await requireUser(req);
    const { words } = z.object({ words: z.array(z.object({ text: z.string().trim().min(1).max(MAX_HIDDEN_CHARS), kind: z.enum(HIDDEN_KINDS) })).min(1).max(500) }).parse(req.body);
    await hideWords(user.id, words);
    return hiddenList(user.id);
  });

  app.delete("/anonymizer/words/:id", async (req): Promise<HiddenList> => {
    const user = await requireUser(req);
    await showWord(user.id, (req.params as { id: string }).id);
    return hiddenList(user.id);
  });

  /** Takes the anonymizer off a file, and with it the words that the person says are only about that file. */
  app.post("/anonymizer/forget", async (req): Promise<HiddenList> => {
    const user = await requireUser(req);
    const { id, words } = z.object({ id: z.string().max(64), words: z.array(z.string().max(64)).max(MAX_HIDDEN_WORDS).default([]) }).parse(req.body);
    await forgetFile(user.id, id, words);
    return hiddenList(user.id);
  });

  /** Which of these files the person looked through, for the shields beside them in a list. */
  app.post("/anonymizer/files", async (req) => {
    const user = await requireUser(req);
    const { ids } = z.object({ ids: z.array(z.string().max(64)).max(500) }).parse(req.body);
    if (!ids.length) return { files: {} };
    return { files: await lookedAt(user.id, ids) };
  });
}
