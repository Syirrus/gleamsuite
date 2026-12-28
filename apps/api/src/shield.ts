import { createHash } from "node:crypto";
import * as Y from "yjs";
import {
  ANONYMIZER_NOTE, Cover, FIND_SAVED_TOOL, LOOSE_FROM, HIDDEN_KINDS, MAX_HIDDEN_WORDS, MAX_LOOK_CHARS, SEARCH_WEB_TOOL, anonymizerOn, cleanHidden, findInBlocks, findPrivate, fingerprint, isEditorKind, leftKey, lookAtDoc, onlyPages,
  splitRequest, withoutSaved, type AIAgentMessage, type AIMessage, type AnonymizerSetting, type FileKind, type FileLook, type HeldBack, type HiddenIn, type HiddenKind, type HiddenList, type HiddenWord, type LookBlock, type LooseWord, type UserPrefs,
  FIND_DOCS_TOOL,
} from "@gleamsuite/core";
import type { AICompletionRequest, AIProvider } from "@gleamsuite/core/ai";
import { FILE_COLUMNS, liveRole, type FileRow } from "./access";
import { isLocalEndpoint, type ChosenModel } from "./aiConfig";
import { db } from "./db";
import { HttpError, id } from "./util";

/*
 * The anonymizer on the server. `guarded` is the one gate to the AI service: hidden words are replaced by labels on
 * the way out and put back on the way in. `Shield` says for one person's request what is hidden, and which files they
 * have looked through. See docs/design/anonymizer.md.
 */

/** Said when a file has to be looked through first. The app knows it by its beginning and offers to do that. */
const lookFirst = (name: string, state: HeldBack) =>
  state === "cannot"
    ? `The anonymizer is on, and “${name}” cannot be looked through yet, so it was not sent. Switch the anonymizer off for this, or use a model on your own network.`
    : `The anonymizer is on. Look through “${name}” first${state === "changed" ? ": something new in it may have to be hidden" : ", so that nothing private is sent"}.`;

export class LookFirst extends HttpError {
  constructor(
    file: { id: string; name: string },
    readonly state: HeldBack,
  ) {
    super(409, lookFirst(file.name, state));
    this.file = { id: file.id, name: file.name };
  }
  readonly file: { id: string; name: string };
}

interface Listed extends HiddenWord {
  gone: boolean;
  lifted: boolean;
}
const listed = (userId: string) => db.query<Listed>("select id, text, kind, n, gone, lifted from hidden_words where user_id = $1 order by created_at, id", [userId]);
const plain = ({ id, text, kind, n }: HiddenWord): HiddenWord => ({ id, text, kind, n });

const hiddenWords = async (userId: string): Promise<HiddenWord[]> => (await listed(userId)).filter((w) => !w.gone).map(plain);

/** What a person hides, and in which of the files they looked through it stands. Of a file they no longer reach, nothing is said. */
export async function hiddenList(userId: string): Promise<HiddenList> {
  const [words, files] = await Promise.all([
    hiddenWords(userId),
    db.query<HiddenIn & { mine: boolean }>(
      `select c.file_id as id, f.name, c.words, f.owner_id = $1 as mine from file_checks c join files f on f.id = c.file_id
       where c.user_id = $1 and f.trashed_at is null and jsonb_array_length(c.words) > 0 order by c.at desc limit 500`,
      [userId],
    ),
  ]);
  const seen = await Promise.all(files.map(async ({ mine, ...f }) => (mine || (await liveRole(userId, [], f.id)) ? [f] : [])));
  return { words, files: seen.flat() };
}

/** Puts words on the person's list. One that was on it before gets its number back, so that old labels stay true. */
export async function hideWords(userId: string, items: { text: string; kind: HiddenKind }[], by: "person" | "app" = "person"): Promise<HiddenWord[]> {
  const wanted = new Map<string, { text: string; kind: HiddenKind }>();
  for (const i of items) {
    const text = cleanHidden(i.text);
    if (text.length > 1) wanted.set(text.toLowerCase(), { text, kind: i.kind });
  }
  if (wanted.size) {
    await db.tx(async (query) => {
      // One at a time for each person: two requests must not give the same number away.
      await query("select id from users where id = $1 for update", [userId]);
      const now = await query<Listed>("select id, text, kind, n, gone, lifted from hidden_words where user_id = $1", [userId]);
      const byText = new Map(now.map((w) => [w.text.toLowerCase(), w]));
      let count = now.filter((w) => !w.gone).length;
      const next = new Map(HIDDEN_KINDS.map((k) => [k, 1 + Math.max(0, ...now.filter((w) => w.kind === k).map((w) => w.n))]));
      const number = (kind: HiddenKind) => {
        const n = next.get(kind)!;
        next.set(kind, n + 1);
        return n;
      };
      for (const [key, item] of wanted) {
        const known = byText.get(key);
        // What the person took off the list does not come back by itself.
        if (known && (!known.gone ? known.kind === item.kind || by === "app" : by === "app" && !known.lifted)) continue;
        if (!known || known.gone) {
          if (++count > MAX_HIDDEN_WORDS) throw new HttpError(400, `At most ${MAX_HIDDEN_WORDS.toLocaleString("en")} words can be hidden. Take some off the list first.`);
        }
        if (known) await query("update hidden_words set gone = false, lifted = false, kind = $2, n = $3, text = $4 where id = $1", [known.id, item.kind, known.kind === item.kind ? known.n : number(item.kind), item.text]);
        else await query("insert into hidden_words (id, user_id, text, kind, n) values ($1, $2, $3, $4, $5)", [id(), userId, item.text, item.kind, number(item.kind)]);
      }
    });
  }
  return hiddenWords(userId);
}

export async function showWord(userId: string, wordId: string): Promise<HiddenWord[]> {
  await db.query("update hidden_words set gone = true, lifted = false where id = $1 and user_id = $2", [wordId, userId]);
  return hiddenWords(userId);
}

/** Takes the anonymizer off a file: nobody looked through it any more, and the words that go with it are off the list. */
export async function forgetFile(userId: string, fileId: string, words: string[]): Promise<void> {
  await db.tx(async (query) => {
    await query("delete from file_checks where user_id = $1 and file_id = $2", [userId, fileId]);
    if (words.length) await query("update hidden_words set gone = true, lifted = true where user_id = $1 and id = any($2::text[]) and not gone", [userId, words]);
  });
}

/* ---- what was looked at ---- */

/** The name counts as well: it goes along with the text. */
export const withName = (name: string, blocks: LookBlock[]): LookBlock[] => [{ as: "title", text: name }, ...blocks];
const blockKey = (b: LookBlock) => fingerprint(b.text);
export const markOf = (blocks: readonly LookBlock[]): string => createHash("sha256").update(JSON.stringify(blocks.map((b) => b.text))).digest("hex");
const tooLong = (blocks: readonly LookBlock[]) => blocks.reduce((n, b) => n + b.text.length, 0) > MAX_LOOK_CHARS;

interface Check {
  file_id: string;
  mark: string;
  seen: string[];
  kept: string[];
  at: Date;
}
const checkOf = async (userId: string, fileId: string): Promise<Check | undefined> => (await db.query<Check>("select file_id, mark, seen, kept, at from file_checks where user_id = $1 and file_id = $2", [userId, fileId]))[0];

/** Which of the hidden words stand in a file. */
function wordsOf(blocks: readonly LookBlock[], words: HiddenWord[]): string[] {
  const cover = new Cover(words);
  return [...new Set(blocks.flatMap((b) => (b.cells ?? [b.text]).flatMap((t) => cover.hits(t).map((h) => h.word.id))))];
}
const filling = new Set<string>();
/** Finds the words of files that were looked through before that was kept: a few at a time, beside everything else. */
export async function fillWords(userId: string, read: (file: FileRow) => Promise<{ blocks: LookBlock[] } | null>): Promise<void> {
  if (filling.has(userId)) return;
  filling.add(userId);
  try {
    const rows = await db.query<FileRow>(`select ${FILE_COLUMNS} from files f join file_checks c on c.file_id = f.id and c.user_id = $1 and c.words is null where f.trashed_at is null order by c.at desc limit 20`, [userId]);
    const words = rows.length ? await hiddenWords(userId) : [];
    for (const file of rows) {
      const look = await read(file).catch(() => null);
      await db.query("update file_checks set words = $3::jsonb where user_id = $1 and file_id = $2 and words is null", [userId, file.id, JSON.stringify(look ? wordsOf(withName(file.name, look.blocks), words) : [])]);
    }
  } finally {
    filling.delete(userId);
  }
}

/** What is surely private in a file is hidden without asking, unless the person let it stand. */
const hideSure = (user: { id: string; name: string }, blocks: LookBlock[], keep: ReadonlySet<string>) =>
  hideWords(user.id, findInBlocks(blocks, user.name).filter((f) => f.sure && !keep.has(leftKey(f.text))).map((f) => ({ text: f.text, kind: f.kind })), "app");

/** A file for its person to look through: what is new since the last time is marked. */
export async function lookThrough(user: { id: string; name: string }, fileId: string, blocks: LookBlock[]): Promise<Pick<FileLook, "blocks" | "mark" | "state" | "kept">> {
  const mark = markOf(blocks);
  if (tooLong(blocks)) return { blocks: [], mark, state: "cannot", kept: [] };
  const check = await checkOf(user.id, fileId);
  await hideSure(user, blocks, new Set(check?.kept));
  if (!check) return { blocks, mark, state: "new", kept: [] };
  const seen = new Set(check.seen);
  return check.mark === mark ? { blocks, mark, state: "ready", kept: check.kept } : { blocks: blocks.map((b) => (seen.has(blockKey(b)) ? b : { ...b, fresh: true })), mark, state: "changed", kept: check.kept };
}

/** The person looked through the file as it is now. `kept` is what they let stand of what was marked. */
export async function lookedThrough(user: { id: string; name: string }, file: FileRow, blocks: LookBlock[], kept: string[]): Promise<void> {
  if (tooLong(blocks)) throw new HttpError(400, "This file is too long to be looked through.");
  const keep = new Set(kept.map(leftKey));
  const words = await hideSure(user, blocks, keep);
  await db.query(
    `insert into file_checks (user_id, file_id, mark, seen, kept, words) values ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb)
     on conflict (user_id, file_id) do update set mark = excluded.mark, seen = excluded.seen, kept = excluded.kept, words = excluded.words, at = now()`,
    [user.id, file.id, markOf(blocks), JSON.stringify(blocks.map(blockKey)), JSON.stringify([...keep].slice(0, 2_000)), JSON.stringify(wordsOf(blocks, words))],
  );
}

/** Which of these files were looked through, and whether they were changed since: roughly, for a list of files. */
export async function lookedAt(userId: string, ids: string[]): Promise<Record<string, "ready" | "changed">> {
  const rows = await db.query<{ file_id: string; changed: boolean }>(
    "select c.file_id, f.updated_at > c.at as changed from file_checks c join files f on f.id = c.file_id where c.user_id = $1 and c.file_id = any($2::text[])",
    [userId, ids],
  );
  return Object.fromEntries(rows.map((r) => [r.file_id, r.changed ? "changed" : "ready"]));
}

/* ---- one request ---- */

export const anonymizerFor = (prefs: UserPrefs | undefined, outside: boolean): { set: AnonymizerSetting; on: boolean } => {
  // A choice counts for the kind of service it was made for.
  const set = prefs?.anonymizer && prefs.anonymizer.outside === outside ? (prefs.anonymizer.on ? "on" : "off") : "auto";
  return { set, on: anonymizerOn(set, outside) };
};

const EARLIER = /<earlier_conversation>[\s\S]*?<\/earlier_conversation>/g;
const SAVED = /<saved_sources>[\s\S]*?<\/saved_sources>/g;

/** What is hidden in one request of a person whose anonymizer is on. */
export class Shield {
  private constructor(
    readonly user: { id: string; name: string },
    private words: HiddenWord[],
    private readonly shown: Set<string>,
    private readonly lifted: HiddenWord[],
    readonly prefs: UserPrefs,
  ) {}

  /** Whether a model on the own network may read scans and photos, once somebody asked. */
  reads?: Promise<boolean>;

  /** Null when it is off. Asked anew for each request: the choice may just have been changed. */
  static async of(user: { id: string }, config: ChosenModel | null): Promise<Shield | null> {
    // Without an AI service nothing goes anywhere.
    if (!config) return null;
    const [row] = await db.query<{ name: string; prefs: UserPrefs | null }>("select name, prefs from users where id = $1", [user.id]);
    if (!row || !anonymizerFor(row.prefs ?? {}, !isLocalEndpoint(config)).on) return null;
    const all = await listed(user.id);
    return new Shield({ id: user.id, name: row.name }, all.filter((w) => !w.gone).map(plain), new Set(all.filter((w) => w.gone && !w.lifted).map((w) => leftKey(w.text))), all.filter((w) => w.gone && w.lifted).map(plain), row.prefs ?? {});
  }

  get cover(): Cover {
    return new Cover(this.words);
  }

  /**
   * What was said before in this conversation. A word in it that went off the list with the anonymizer of its file stays
   * hidden here: it was read, or written down, while it was. Not what the person asks just now, nor what stands on a
   * page of the web. `labels` are the words that the conversation has as labels, where that is known: any other one
   * the AI service has had as it is.
   */
  recall(messages: AIAgentMessage[], asked: string, labels?: string[]): void {
    if (!this.lifted.length) return;
    const last = messages.findLastIndex((m) => m.role === "user");
    const own: string[] = [];
    const said: string[] = [];
    for (const [i, m] of messages.entries()) {
      if (m.role === "assistant") said.push(JSON.stringify(m));
      else if (m.role === "tool") {
        if (m.name !== SEARCH_WEB_TOOL && !(m.name === FIND_SAVED_TOOL && onlyPages(m.content))) own.push(m.content);
      } else {
        const words = withoutSaved(m.content);
        const front = m.content.slice(0, m.content.length - words.length);
        said.push(...(front.match(EARLIER) ?? []));
        own.push(front.replace(EARLIER, "").replace(SAVED, (b) => (onlyPages(b) ? "" : b)));
        if (i === last) own.push(asked ? words.replace(asked, () => "") : words);
        else said.push(words);
      }
    }
    const cover = new Cover(this.lifted);
    const known = labels && new Set(labels.map((t) => t.toLowerCase()));
    const hits = (texts: string[]) => texts.flatMap((t) => cover.hits(t, true).map((h) => h.word));
    const there = new Set([...hits(own), ...hits(said).filter((w) => !known || known.has(w.text.toLowerCase()))].map((w) => w.id));
    this.words = [...this.words, ...this.lifted.filter((w) => there.has(w.id) && !this.words.some((o) => o.id === w.id))];
  }

  /** Hides what is surely private in what the person wrote, such as a phone number, from now on. */
  async learn(texts: string[]): Promise<void> {
    const cover = this.cover;
    const found = texts.flatMap((t) => findPrivate(t, { sureOnly: true })).filter((f) => !this.shown.has(leftKey(f.text)) && cover.cover(f.text) === f.text);
    if (found.length) this.words = await hideWords(this.user.id, found.map((f) => ({ text: f.text, kind: f.kind })), "app");
  }

  /** Why the text of a file must stay here; null when the person looked through it as it is now. */
  async holds(file: Pick<FileRow, "id" | "name">, blocks: LookBlock[] | null): Promise<HeldBack | null> {
    if (!blocks || tooLong(blocks)) return "cannot";
    const check = await checkOf(this.user.id, file.id);
    return !check ? "new" : check.mark === markOf(withName(file.name, blocks)) ? null : "changed";
  }

  /**
   * The same for a file that is open in an editor and changes all the time: it is held back only when a likely name or
   * the like turned up that the person was not asked about. What is surely private is hidden without asking.
   */
  async holdsOpen(file: Pick<FileRow, "id" | "name">, blocks: LookBlock[]): Promise<HeldBack | null> {
    if (tooLong(blocks)) return "cannot";
    const all = withName(file.name, blocks);
    const check = await checkOf(this.user.id, file.id);
    if (!check) return "new";
    if (check.mark === markOf(all)) return null;
    const seen = new Set(check.seen);
    const kept = new Set(check.kept);
    const news = findInBlocks(all.filter((b) => b.cells || !seen.has(blockKey(b))), this.user.name).filter((f) => !kept.has(leftKey(f.text)) && !this.shown.has(leftKey(f.text)));
    const sure = news.filter((f) => f.sure);
    if (sure.length) this.words = await hideWords(this.user.id, sure.map((f) => ({ text: f.text, kind: f.kind })), "app");
    const cover = this.cover;
    return news.some((f) => !f.sure && cover.cover(f.text) === f.text) ? "changed" : null;
  }

  /**
   * Text that GleamSuite adds by itself and nobody looked through, such as the names of all files: what is likely
   * private in it is covered for this request alone, without asking. Not what the person wrote themselves, nor what
   * they let stand in a file. `before` are words covered that way earlier in the conversation: the answers have them.
   */
  async coverWith(loose: string[], typed: string, before: LooseWord[] = [], said: string[] = []): Promise<Cover> {
    const extra: HiddenWord[] = [];
    if (loose.length || before.length || said.length) {
      const kept = new Set((await db.query<{ kept: string[] }>("select kept from file_checks where user_id = $1", [this.user.id])).flatMap((r) => r.kept));
      const cover = this.cover;
      const asked = typed.toLowerCase().replace(/\s+/g, " ");
      const taken = new Set<string>();
      for (const f of [...before, ...loose.flatMap((t) => findPrivate(t, { own: this.user.name })), ...said.flatMap((t) => findPrivate(t, { own: this.user.name, server: true }))]) {
        const key = leftKey(f.text);
        if (taken.has(key) || kept.has(key) || this.shown.has(key) || asked.includes(f.text.toLowerCase().replace(/\s+/g, " ")) || cover.cover(f.text) !== f.text) continue;
        taken.add(key);
        extra.push({ id: "", text: cleanHidden(f.text), kind: f.kind, n: LOOSE_FROM + extra.length });
      }
    }
    return new Cover([...this.words, ...extra]);
  }
}
/** What the person typed in a request, without what the app put before and after it. */
export const typedIn = (messages: { role: string; content: string }[]): string[] => messages.flatMap((m) => (m.role === "user" ? [splitRequest(withoutSaved(m.content)).request] : []));

/** What a request that was handed over brings along: gathered by an assistant, not typed by the person. */
export const handedIn = (messages: { role: string; content: string }[]): string[] => messages.flatMap((m) => (m.role === "user" && splitRequest(m.content).material ? [m.content.slice(m.content.indexOf("<handoff_material>"))] : []));

/** What the assistant's tools say about files the person did not look through: their names, above all. */
export const looseIn = (messages: AIAgentMessage[], not: readonly string[] = []): string[] => messages.flatMap((m) => (m.role === "tool" && m.name !== SEARCH_WEB_TOOL && m.name !== FIND_SAVED_TOOL && m.name !== FIND_DOCS_TOOL && !not.includes(m.name) ? [m.content] : []));

const CHANGE_LOG = /<change_log>[\s\S]*?<\/change_log>/g;
const NO_LOG = "<change_log>\nWhat was changed is written down by the app, but held back: the user's anonymizer is on, and nobody looked through these words. If the user asks what was changed, say that.\n</change_log>";
const NO_PICTURES = "[Pictures came with this message. They are held back while the user's anonymizer is on, so you have not seen them. Say so if they matter.]";

/** The AI service behind the gate: what goes to it is covered, and what comes back has the real words again. */
export function guarded(provider: AIProvider, cover: Cover): AIProvider {
  const deepCover = (value: unknown): unknown =>
    typeof value === "string" ? cover.cover(value, true)
    : Array.isArray(value) ? value.map(deepCover)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [cover.cover(k), deepCover(v)]))
    : value;
  // What people type, and what repeats it, is covered without its capitals too. A file is covered as its screen showed it.
  const message = <M extends AIMessage | AIAgentMessage>(m: M): M => {
    if (m.role === "user") {
      const { images, ...rest } = m as Extract<AIAgentMessage, { role: "user" }>;
      return { ...rest, content: `${cover.cover(rest.content.replace(CHANGE_LOG, NO_LOG), true)}${images?.length ? `\n\n${NO_PICTURES}` : ""}` } as M;
    }
    if (m.role === "assistant") {
      const { providerData, ...rest } = m as Extract<AIAgentMessage, { role: "assistant" }>;
      const own = providerData === undefined ? undefined : JSON.stringify(providerData);
      return {
        ...rest, content: cover.cover(rest.content, true),
        ...("toolCalls" in rest && rest.toolCalls ? { toolCalls: rest.toolCalls.map((c) => ({ ...c, arguments: deepCover(c.arguments) as Record<string, unknown> })) } : {}),
        // What the service said itself goes back as it was, unless a word in it was hidden since.
        ...(own !== undefined && cover.cover(own, true) === own ? { providerData } : {}),
      } as M;
    }
    // A page of the web may hold a word of the list by chance.
    return { ...m, content: cover.cover(m.content, false, m.role === "tool" && m.name === SEARCH_WEB_TOOL) };
  };
  return {
    id: provider.id,
    model: provider.model,
    async *stream(request: AICompletionRequest) {
      const system = cover.cover(request.system);
      const messages = request.messages.map(message);
      const text = cover.stream();
      const thought = cover.stream();
      let edit = { name: "", out: cover.stream(true) };
      /** What was held back because half a label may follow. */
      const rest = function* () {
        const [a, b] = [thought.end(), text.end()];
        if (a) yield { type: "thinking" as const, text: a };
        if (b) yield { type: "delta" as const, text: b };
      };
      for await (const chunk of provider.stream({ ...request, system: `${system}\n\n${ANONYMIZER_NOTE}`, messages })) {
        if (chunk.type === "delta" || chunk.type === "thinking") {
          const out = (chunk.type === "delta" ? text : thought).push(chunk.text);
          if (out) yield { ...chunk, text: out };
        } else if (chunk.type === "tool_delta") {
          yield* rest();
          if (chunk.name !== edit.name) edit = { name: chunk.name, out: cover.stream(true) };
          const out = edit.out.push(chunk.text);
          if (out) yield { ...chunk, text: out };
        } else if (chunk.type === "tool_call") {
          yield* rest();
          edit = { name: "", out: cover.stream(true) };
          const { call } = chunk;
          // A search goes out to the web, where hidden words must not go either.
          yield { ...chunk, call: { ...call, arguments: call.name === SEARCH_WEB_TOOL ? cover.deepStrip(call.arguments) : cover.deep(call.arguments) } };
        } else {
          yield* rest();
          yield chunk;
        }
      }
    },
  };
}

/** The pieces of a stored document, to be looked through or compared with what was. */
export function blocksOfState(kind: FileKind, state: Uint8Array | null, sheet?: Parameters<typeof lookAtDoc>[2]): LookBlock[] {
  if (!state || !isEditorKind(kind)) return [];
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    return lookAtDoc(kind, doc, sheet);
  } finally {
    doc.destroy();
  }
}
