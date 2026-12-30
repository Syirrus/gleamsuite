import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import {
  CONTINUE_IN_FILE_TOOL, JOB_MIN_RESERVE, MAX_BROUGHT, PICTURE_SIDE, READ_SKILL_TOOL, SAVE_COUNTS_TOOL, SAVE_SKILL_TOOL, TEXT_SIDE, tokensOf, type AddonChoice, type ChatAddon, WALLPAPER_SIDE, cleanWallpaper, jobRequestLine, mapToKeep, researchTitle, type AIJobLive, type AIJobStatus, type AIPublicConfig, type AIReferences, type AIReferenceInfo,
  type FileKind, type MapAsk, type MapView, type User,
  FIND_DOCS_TOOL,
} from "@gleamsuite/core";
import {
  EMPTY_VIEW, diff, driveTools, findPlace, headline, leftSomething, madeBy, mustWait, newKey, nowFirst, phaseOf, researchByName, runDriveOps, runLoop, scanUnfinished, setWallpaperFrom, stepReader, tellDriveChanges,
  turnOf, wordingChanged, MAX_QUEUED, type AgentHost, type Brought, type CallApi, type DriveTree, type HeldChoice, type JobSnapshot, type OpLog, type QueuedMessage, type RunAddon, type RunEvent, type RunRecord, type RunRequest, type RunState,
  type RunView, type RunWord, type Turn,
} from "@gleamsuite/core/agent";
import { ChangeKeeper, SERVER_KINDS, carriedOf, isFileStep, tellFileChanges, type AgentTools, type DrawingStore, type FileRun, type Handoff, type MadeFile, type ReadAnswer } from "@gleamsuite/core/agent";
import { requireAccess, type FileRow } from "./access";
import { addonStep, callAddon, mayUse } from "./addons";
import { RUN_HEADER, actAs, toUser, type Ctx } from "./auth";
import { db } from "./db";
import { docStateFromMarkdown } from "./docState";
import { MODULE_OF, openFileWork, type FileWork, type OpenFile } from "./fileWork";
import { SERVER_HOLDER, addOutcome, jobLimits, runAdmission } from "./jobs";
import { MAX_PICTURE_BYTES, shrinkPicture, wallpaperJpeg } from "./pictures";
import { fileResearch } from "./research";
import { findInDocs } from "./docs";
import { noteUse, offerSkill } from "./skills";
import { docReader, modelContextTokens, runAgentStep } from "./routes/ai";
import { BEFORE_ASSISTANT, documentNow, mergeEdit } from "./rooms";
import { LookFirst } from "./shield";
import { HttpError, id } from "./util";
import { config } from "./config";
import { tellAsking, tellSoon } from "./tell";

/*
 * Requests to the assistant that this server works on itself: in Drive, on Re:Search and inside files. The loop is the one the browser
 * uses (packages/core/src/agent); here it gets the server's own API to work with, as the person who asked, and what
 * it shows is saved and passed on to whoever is watching. Nobody has to be. A run is saved before each step of the
 * model, so after a restart it goes on from there; what it changes is written down before and after each change.
 */

/** How often a server says it still works on its runs, and hears what other servers were told for them. */
const BEAT_MS = 5_000;
/** A server that has not said so for this long is gone, and its runs are taken over. */
const LEASE = "45 seconds";
/** What is shown is passed on this often at most. */
const TELL_MS = 40;
/** What happened is kept for watchers that come back, up to this many events and this much text. */
const RING = 1_500;
const RING_CHARS = 1_000_000;
/** How long a run waits when it asks something on the way, before it goes on without. */
const PATIENCE_MS = 15 * 60_000;
/** How long one run may work in all. */
const LONGEST_MS = 2 * 3600_000;
/** Runs of one person that work or wait for room. */
const MOST_AT_ONCE = 10;
const TOO_MANY = `${MOST_AT_ONCE} requests are being worked on already. Wait until one of them is done.`;
/** What may be kept of one person's requests. */
const MOST_KEPT_BYTES = 256 * 1024 * 1024;
const VIEW_LIMIT = 4 * 1024 * 1024;

type Phase = "run" | "finish" | "apply" | "ended";

interface RunRow {
  id: string;
  job_id: string;
  user_id: string;
  turn_key: string;
  phase: Phase;
  request: RunRequest;
  links: string[];
  snapshot: JobSnapshot | null;
  extra: Extra | null;
  view: RunState;
  n: number;
  log: Log | null;
  words: RunWord[];
}

/** What a run gathered that its last step does not say. */
interface Extra {
  record: Omit<RunRecord, "askNext" | "askSkill">;
  /** Files of the person's own that were read, to be kept with the answer. */
  files: string[];
  how?: "done" | "stopped" | "failed";
}

/** How far approved changes have been made, and whether the task knows of them. */
type Log = OpLog & {
  told?: true;
  /** In a file: the change to the document itself, worked out and written down before it is made. */
  edit?: { epoch: number; version: string; update: string };
  /** The files made from this one, each under an id that was chosen before. */
  made?: (MadeFile | { id: string })[];
};

const REPLACED = "This file was taken back to an earlier version since, so these changes do not fit it any more. Ask again, and the assistant works from the file as it is now.";
/** What this server says to a request it cannot take, once it is on its way. */
class Unfit extends Error {}

type Why = "stop" | "lost" | "leave" | "long";

/** A call to GleamSuite's own API that was refused, with the words it was refused in. */
class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** A file that this person may change, and that is not in the trash. */
async function editable(ctx: Ctx, fileId: string) {
  const access = await requireAccess(ctx, fileId, "editor");
  if (access.file.trashed_at) throw new HttpError(404, "This file is in the trash");
  return access;
}

const clean = <T,>(value: T): string => JSON.stringify(value).replaceAll("\\u0000", "");
/** What the database says has a severity. Such words, like a step this server does not accept from itself, are for the log. */
const inside = (err: unknown) => err instanceof ZodError || (err instanceof Error && "severity" in err);
const messageOf = (err: unknown) =>
  inside(err) ? "Something in this request did not fit, so it was not finished. That is a mistake in GleamSuite, not yours." : err instanceof Error ? err.message : String(err);

/** What answers something that a run asked on its way. */
type Answer = Extract<RunWord, { say: "search" | "where" | "open" | "run" }>;

/** One run, while this server works on it. */
class Run {
  readonly id: string;
  readonly jobId: string;
  readonly userId: string;
  state: RunState;
  n: number;
  private told: RunState;
  private readonly ring: { event: RunEvent; size: number }[] = [];
  private ringChars = 0;
  /** The number that the oldest kept event follows on. */
  private ringFrom: number;
  private readonly watchers = new Set<(event: RunEvent) => void>();
  private telling: ReturnType<typeof setTimeout> | null = null;
  private reporting: ReturnType<typeof setTimeout> | null = null;
  readonly abort = new AbortController();
  private why: Why | null = null;
  /** Stops what comes after the answer: asking the model for next steps. */
  readonly after = new AbortController();
  private readonly identity: ReturnType<typeof actAs>;
  private readonly request: RunRequest;
  private readonly turnKey: string;
  private readonly links: string[];
  private snapshot: JobSnapshot | null;
  private extra: Extra | null;
  private log: Log | null;
  private phase: Phase;
  private refInfo: AIReferenceInfo[] = [];
  private readonly reading = new Set<string>();
  private record: RunRecord;
  private readonly enough = { current: false };
  /** What waits for the person to say something: a search and a map may both ask. */
  private readonly asking = new Set<(word: Answer) => void>();
  private since = Date.now();
  /** Milliseconds it had worked before this server had it; all of it, once it ended. */
  private before: number;
  private making: Promise<string | null> | null = null;
  /** In a file: the copy of it that is worked on, and the log of what was changed in it. */
  private copy: Promise<FileWork> | null = null;
  private changes: ChangeKeeper | null = null;
  private keepOff = false;
  /** Resolves when nothing is left to do here. */
  readonly over: Promise<void>;

  constructor(
    private readonly runner: Runner,
    row: RunRow,
  ) {
    this.id = row.id;
    this.jobId = row.job_id;
    this.userId = row.user_id;
    this.request = row.request;
    this.turnKey = row.turn_key;
    this.links = row.links;
    this.phase = row.phase;
    this.snapshot = row.snapshot;
    this.extra = row.extra;
    this.log = row.log;
    this.before = row.view.seconds * 1000;
    // Later than any number given out before, by this server or another, so a watcher that comes back is never told less.
    this.n = this.ringFrom = Math.max(Date.now(), Number(row.n) + 1);
    this.record = { said: "", proposed: [], ...row.extra?.record };
    for (const f of row.extra?.files ?? []) this.reading.add(f);
    this.state = this.told = row.view;
    for (const word of row.words) this.hear(word);
    this.identity = actAs(row.user_id, row.links);
    this.over = this.live().finally(() => {
      if (this.telling) clearTimeout(this.telling);
      if (this.reporting) clearTimeout(this.reporting);
      this.identity.end();
      this.runner.pictures.delete(this.id);
      void this.copy?.then((w) => w.close(), () => {});
    });
  }

  /* ---------------- what there is to see ---------------- */

  private set(next: Partial<RunState>): void {
    this.state = { ...this.state, ...next };
    this.telling ??= setTimeout(() => this.tell(), TELL_MS);
    this.reporting ??= setTimeout(() => void this.report(), 2_000);
  }
  private readonly show = <K extends keyof RunView>(key: K, next: RunView[K] | ((now: RunView[K]) => RunView[K])): void =>
    this.set({ [key]: typeof next === "function" ? (next as (now: RunView[K]) => RunView[K])(this.state[key]) : next } as Partial<RunState>);

  private get seconds(): number {
    return Math.round((this.before + (this.state.ended ? 0 : Date.now() - this.since)) / 1000);
  }

  private tell(): void {
    if (this.telling) clearTimeout(this.telling);
    this.telling = null;
    const patch = diff(this.told, this.state);
    if (!patch) return;
    this.told = this.state;
    const event: RunEvent = { n: ++this.n, patch };
    const size = JSON.stringify(patch).length;
    this.ring.push({ event, size });
    this.ringChars += size;
    while (this.ring.length > RING || (this.ringChars > RING_CHARS && this.ring.length > 1)) {
      const gone = this.ring.shift()!;
      this.ringChars -= gone.size;
      this.ringFrom = gone.event.n;
    }
    for (const send of this.watchers) send(event);
  }

  /** Sends what happened since event `after`, or all there is to see, and then whatever happens. Returns how to stop. */
  watch(after: number, send: (event: RunEvent) => void): () => void {
    this.tell();
    if (after !== this.n) {
      if (after >= this.ringFrom && after < this.n) for (const { event } of this.ring) if (event.n > after) send(event);
      if (after < this.ringFrom || after > this.n) send({ n: this.n, state: { ...this.state, seconds: this.seconds } });
    }
    this.watchers.add(send);
    return () => void this.watchers.delete(send);
  }
  get watched(): boolean {
    return this.watchers.size > 0;
  }

  /** What the task list shows, on every device. */
  private async report(): Promise<void> {
    if (this.reporting) clearTimeout(this.reporting);
    this.reporting = null;
    if (this.why === "lost" || this.why === "leave") return;
    const s = this.state;
    const live: AIJobLive = {
      phase: phaseOf(s, !!(s.held || s.opening || s.asks || s.where)).slice(0, 80),
      thought: s.live?.thinking ? headline(s.live.thinking).slice(0, 300) : "",
      rate: s.rate === null ? null : Math.round(s.rate * 10) / 10,
      question: s.question ? { text: s.question.text.slice(0, 2000), options: s.question.options.slice(0, 4).map((o) => o.slice(0, 300)) } : null,
      staged: s.staged.length,
      seconds: this.seconds,
      window: this.window,
      held: s.staged.length ? s.waits : null,
    };
    await db.query("update ai_jobs set live = $3::jsonb, updated_at = now() where id = $1 and holder = $2", [this.jobId, this.runner.holder, clean(live)]).catch(() => {});
  }
  private window: number | null = null;

  /* ---------------- what is kept ---------------- */

  /** Writes down where the run is. Finding that another server has it now, this one lets go. */
  private async keep(more: { phase?: Phase; status?: AIJobStatus } = {}): Promise<void> {
    if (more.phase) this.phase = more.phase;
    const { map, ...record } = this.record;
    delete record.askNext;
    delete record.askSkill;
    // Where the person is, is never written down.
    const kept = (m: MapView | null | undefined) => (m ? mapToKeep(m) : m);
    this.extra = { ...this.extra, record: { ...record, ...(map ? { map: kept(map)! } : {}) }, files: [...this.reading] };
    let view: RunState = { ...this.state, ...(more.status ? { status: more.status } : {}), map: kept(this.state.map) ?? null, live: null, seconds: this.seconds, effects: [] };
    if (clean(view).length > VIEW_LIMIT) view = { ...view, evidence: view.evidence.map((e) => ({ ...e, text: e.text.slice(0, 2_000) })), found: view.found.map((f) => (f.text ? { ...f, text: f.text.slice(0, 2_000) } : f)) };
    const rows = await db.query<{ id: string }>(
      `update ai_runs set phase = $3, snapshot = $4::jsonb, extra = $5::jsonb, view = $6::jsonb, n = $7, log = $8::jsonb, beat_at = now(), updated_at = now(),
         holder = case when $3 = 'ended' then null else holder end
       where id = $1 and holder = $2 returning id`,
      [this.id, this.runner.holder, this.phase, this.snapshot ? clean(this.snapshot) : null, clean(this.extra), clean(view), this.n + 1, this.log ? clean(this.log) : null],
    );
    if (!rows.length && !(await this.stillOurs())) this.leave("lost");
    // Let go in between, the run is another server's to write about.
    this.abortIfGone();
    if (more.status) {
      await db.query(
        `update ai_jobs set status = $3, context = greatest($4::integer, 0), beat_at = now(), updated_at = now(), answer = null,
           stop_requested = case when $3 in ('running', 'queued') then stop_requested else false end
         where id = $1 and holder = $2`,
        [this.jobId, this.runner.holder, more.status, Math.round(this.state.used)],
      );
      // Whoever hears of the end may act on it at once, so it is written down first.
      this.set({ status: more.status });
      this.tell();
      await this.report();
    }
  }
  /** After its end a run has no holder any more, and still belongs to the server that ended it. */
  private async stillOurs(): Promise<boolean> {
    const [row] = await db.query<{ holder: string | null; phase: Phase }>("select holder, phase from ai_runs where id = $1", [this.id]);
    if (!row || row.holder || row.phase !== "ended" || this.phase !== "ended") return false;
    await db.query("update ai_runs set view = $2::jsonb, n = $3, updated_at = now() where id = $1 and holder is null and phase = 'ended'", [this.id, clean({ ...this.state, map: this.state.map ? mapToKeep(this.state.map) : null, live: null, seconds: this.seconds, effects: [] }), this.n]);
    return true;
  }
  private abortIfGone(): void {
    if (this.why === "lost" || this.why === "leave") throw new DOMException("Let go", "AbortError");
  }

  /* ---------------- what it hears ---------------- */

  /** Someone, or this server itself, ends the work. */
  leave(why: Why): void {
    // Letting go comes before anything else: then it is for whoever has the run next to end it.
    if (!this.why || why === "lost" || why === "leave") this.why = why;
    this.abort.abort();
    this.after.abort();
  }

  hear(word: RunWord): void {
    const s = this.state;
    if (word.say === "message") {
      if (s.queue.some((q) => q.id === word.id) || s.added.some((a) => a.id === word.id) || s.queue.length >= MAX_QUEUED) return;
      const refs = (word.refs ?? []).filter((r) => !s.refs.includes(r));
      if (refs.length) this.set({ refs: [...s.refs, ...refs] });
      const books = (word.brought ?? []).filter((b) => !s.brought.some((o) => o.id === b.id));
      if (books.length) this.set({ brought: [...s.brought, ...books].slice(0, MAX_BROUGHT) });
      this.show("queue", (q) => nowFirst([...q, { id: word.id, text: word.text, now: word.now }]));
      if (refs.length && this.identity) void this.lookUpRefs();
    } else if (word.say === "unqueue") this.show("queue", (q) => q.filter((m) => m.id !== word.id));
    else if (word.say === "enough") this.enough.current = true;
    else for (const take of [...this.asking]) take(word);
  }

  /** Waits for the person to say something, for a while; null when they do not, or the run is stopped. */
  private wait<T>(signal: AbortSignal, take: (word: Answer) => T | undefined): Promise<T | null> {
    return new Promise((resolve) => {
      const end = (v: T | null) => {
        clearTimeout(timer);
        quiet();
        signal.removeEventListener("abort", stop);
        this.asking.delete(hear);
        resolve(v);
      };
      const stop = () => end(null);
      const hear = (word: Answer) => {
        const v = take(word);
        if (v !== undefined) end(v);
      };
      const timer = setTimeout(stop, this.runner.patience);
      const quiet = tellAsking(this.runner.app, this.userId, () => this.state);
      if (signal.aborted) return stop();
      signal.addEventListener("abort", stop, { once: true });
      this.asking.add(hear);
      void this.report();
    });
  }

  /* ---------------- what it works with ---------------- */

  private async call(path: string, o: { method?: string; body?: unknown; signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<{ body: Buffer; type: string }> {
    const raw = Buffer.isBuffer(o.body);
    const res = await this.runner.app.inject({
      method: (o.method ?? (o.body === undefined ? "GET" : "POST")) as "GET",
      url: `/api${path}`,
      headers: { [RUN_HEADER]: this.identity.token, ...(o.body !== undefined && !raw ? { "content-type": "application/json" } : {}), ...o.headers },
      ...(o.body !== undefined ? { payload: raw ? (o.body as Buffer) : JSON.stringify(o.body) } : {}),
      ...(o.signal ? { signal: o.signal } : {}),
    });
    if (res.statusCode >= 400) {
      let words = "";
      try {
        words = String((JSON.parse(res.body) as { error?: unknown }).error ?? "");
      } catch {
        /* no words */
      }
      throw new Refused(res.statusCode, words || `The server answered ${res.statusCode}`);
    }
    return { body: res.rawPayload, type: String(res.headers["content-type"] ?? "") };
  }
  private readonly api: CallApi = async <T,>(path: string, opts?: Parameters<CallApi>[1]): Promise<T> => {
    const { body, type } = await this.call(path, opts);
    return (/json/.test(type) && body.length ? JSON.parse(body.toString("utf8")) : undefined) as T;
  };

  private async picture(fileId: string): Promise<Buffer> {
    const { file } = await this.api<{ file: { size: number } }>(`/files/${fileId}`);
    if (file.size > MAX_PICTURE_BYTES) throw new Error("the picture is too large to look at.");
    return (await this.call(`/files/${fileId}/download`)).body;
  }

  private async person(): Promise<Ctx> {
    const [row] = await db.query("select * from users where id = $1 and disabled_at is null", [this.userId]);
    if (!row) throw new Refused(401, "This account is switched off");
    return { user: await toUser(row), linkIds: this.links, run: true };
  }

  private async lookUpRefs(): Promise<void> {
    if (!this.state.refs.length) return;
    const got = await this.api<AIReferences>("/ai/references", { body: { ids: this.state.refs } }).catch(() => null);
    if (got) this.refInfo = got.files;
  }

  private tools(tree: DriveTree) {
    const { api } = this;
    return driveTools({
      api,
      rootId: this.request.folderId,
      rootName: tree.name,
      items: tree.items,
      truncated: tree.truncated,
      onOpen: (item) => {
        if (!this.watched) throw new Error("The user is not looking right now, so nothing was opened. Tell them which file it is and where.");
        // Only for whoever is watching now: someone who comes later must not be taken away from what they do.
        this.set({ effects: [{ do: "open", item: { id: item.id, name: item.name, kind: item.kind } }] });
        this.tell();
        this.state = this.told = { ...this.state, effects: [] };
      },
      readText: async (ids, about, untilRead) => {
        if (!ids.length) return { files: [] };
        for (const one of ids) this.reading.add(one);
        const read = () => api<ReadAnswer>("/ai/read", { body: { ids, ...(about ? { about } : {}) } });
        const first = await read();
        const scans = first.files.filter((f) => !f.held && f.scan?.whole && scanUnfinished(f)).map((f) => f.id);
        if (!scans.length || !untilRead) return first;
        await untilRead(scans);
        return read();
      },
      search: async (text) => (await api<{ files: { id: string }[] }>(`/files?q=${encodeURIComponent(text)}`)).files.map((f) => f.id),
      look: async (fileId, question, transcribe) => {
        const image = await shrinkPicture(await this.picture(fileId), transcribe ? TEXT_SIDE : PICTURE_SIDE, 1_900_000);
        return api<{ text: string; open?: boolean }>("/ai/look", { body: { id: fileId, image, ...(question ? { question } : {}), ...(transcribe ? { transcribe } : {}) } });
      },
      setWallpaper: async (args, numbered) => {
        const said = await setWallpaperFrom(
          {
            api,
            photo: async (item) => {
              const { jpeg, accent } = await wallpaperJpeg(await this.picture(item.id), WALLPAPER_SIDE);
              const { body } = await this.call("/auth/me/wallpaper", { method: "POST", body: jpeg, headers: { "content-type": "image/jpeg", ...(accent ? { "x-wallpaper-accent": accent } : {}) } });
              return cleanWallpaper((JSON.parse(body.toString("utf8")) as { wallpaper: unknown }).wallpaper);
            },
            accent: async (photo) => (await wallpaperJpeg((await this.call(`/wallpapers/${photo}`)).body, WALLPAPER_SIDE)).accent,
            save: async (next) => {
              const { kind, preset, blur, shade, depth, matchAccent, photoAccent } = next;
              const { user } = await api<{ user: User }>("/auth/me", { method: "PATCH", body: { wallpaper: { kind, preset, blur, shade, depth, matchAccent, photoAccent } } });
              return cleanWallpaper(user.wallpaper);
            },
          },
          args,
          numbered,
        );
        this.set({ effects: [{ do: "wallpaper" }] });
        this.tell();
        this.state = this.told = { ...this.state, effects: [] };
        return said;
      },
    });
  }

  /** The tools for what it works on: Drive as it was when the run began, or its copy of the file. */
  private async toolbox(): Promise<AgentTools> {
    if (!this.request.file) return { ...this.tools(this.state.tree!), apply: () => {} };
    const { tools } = await this.fileWork();
    const pictures = this.runner.pictures.get(this.id);
    return { ...tools, ...(pictures ? { getImages: async () => pictures } : {}) };
  }

  /** The file as it is now, if the person may still change it. */
  private async fileNow(): Promise<{ file: FileRow; own: boolean }> {
    const { file, role } = await editable(await this.person(), this.request.file!.id);
    return { file, own: role === "owner" };
  }

  /** Takes the document as it is now. What the assistant proposes counts by it, so it stays until that is decided on. */
  private async copyFile(): Promise<void> {
    const { file } = await this.fileNow();
    const { state, epoch } = await documentNow(file.id);
    await db.query(
      `insert into ai_run_files (run_id, file_id, epoch, state) select id, $3, $4, $5 from ai_runs where id = $1 and holder = $2
       on conflict (run_id) do update set epoch = excluded.epoch, state = excluded.state`,
      [this.id, this.runner.holder, file.id, epoch, state],
    );
  }
  private async baseEpoch(): Promise<number | null> {
    const [row] = await db.query<{ epoch: number }>("select epoch from ai_run_files where run_id = $1", [this.id]);
    return row?.epoch ?? null;
  }
  private fileWork(): Promise<FileWork> {
    return (this.copy ??= (async () => {
      const [base] = await db.query<{ state: Uint8Array }>("select state from ai_run_files where run_id = $1", [this.id]);
      if (!base) throw new Unfit("What the assistant went by in this file is not there any more. Ask again.");
      const { file, own } = await this.fileNow();
      const open: OpenFile = { id: file.id, kind: file.kind, name: file.name, parentId: own ? file.parent_id : null };
      return openFileWork(open, new Uint8Array(base.state), { api: this.api, drawings: this.drawings(file.id), here: this.request.file!.here, zone: this.request.person.zone });
    })());
  }
  private changeLog = (fileId: string): ChangeKeeper => (this.changes ??= new ChangeKeeper(this.api, fileId));

  private drawings(fileId: string): DrawingStore {
    return {
      save: async (svg) => (JSON.parse((await this.call(`/files/${fileId}/media`, { method: "POST", body: Buffer.from(svg), headers: { "content-type": "image/svg+xml" } })).body.toString("utf8")) as { url: string }).url,
      load: async (src) => {
        const inside = /^data:image\/svg\+xml(;[^,]*)?,(.*)$/s.exec(src);
        if (inside) return /;base64/i.test(inside[1] ?? "") ? Buffer.from(inside[2]!, "base64").toString("utf8") : decodeURIComponent(inside[2]!);
        const path = /^\/api(\/files\/[\w-]+\/media\/[\w-]+)$/.exec(src)?.[1];
        if (!path) return null;
        const { body, type } = await this.call(path);
        return /svg/i.test(type) ? body.toString("utf8") : null;
      },
    };
  }

  /** The research this conversation is kept in, made at its first question. Null when nothing is kept. */
  private ensure(ask: string): Promise<string | null> {
    if (this.state.research) return Promise.resolve(this.state.research.id);
    if (!this.request.keep || this.keepOff) return Promise.resolve(null);
    this.making ??= this.api<{ id: string; title: string }>("/research", { body: { ask: ask.slice(0, 2_000), ...(this.request.file ? { fileId: this.request.file.id } : this.request.chat && !this.request.page ? { chat: true, ...(this.request.addon ? { addon: this.request.addon } : {}) } : this.request.quick ? { quick: true } : {}) } }).then(
      async (r) => {
        this.set({ research: r });
        // Written down at once, so that after a break the same one is gone on with.
        await db.query("update ai_runs set view = jsonb_set(view, '{research}', $3::jsonb) where id = $1 and holder = $2", [this.id, this.runner.holder, clean(r)]).catch(() => {});
        return r.id;
      },
      (err: unknown) => {
        this.making = null;
        if (err instanceof Refused && err.status === 403) this.keepOff = true;
        return null;
      },
    );
    return this.making;
  }

  /** Saves the exchange in Research. Saved again, only what came of it is taken over. */
  private async saveTurn(): Promise<void> {
    const { turn } = this.state;
    // In Drive's own panel a question becomes research only once something was looked up for it, as in the browser.
    if (!turn || !this.request.keep || !(this.request.page || this.request.chat || this.state.research)) return;
    // What the assistant of a file looks up is kept with the file, and nothing else that is said there.
    if (this.request.file && !(turn.from?.length || turn.seen?.length || turn.sources?.length)) return;
    const { key, ...rest } = turn;
    for (let tries = 0; ; tries++) {
      const research = await this.ensure(this.request.turns[0]?.ask ?? this.request.instruction);
      if (!research) {
        if (this.keepOff || tries >= 3) return void (this.keepOff || this.set({ problem: "This answer could not be saved." }));
      } else {
        try {
          await this.api(`/research/${research}/turns/${key}`, { method: "PUT", body: { turn: rest, ...(this.reading.size ? { files: [...this.reading].slice(0, 24), given: [...this.state.refs, ...(this.state.opens ?? [])] } : {}) } });
          return this.set({ problem: null });
        } catch (err) {
          if (err instanceof Refused && err.status < 500 && err.status !== 429) return this.set({ problem: err.status === 404 ? "This research was deleted, so new answers are not saved." : err.message });
          if (tries >= 3) return this.set({ problem: "This answer could not be saved." });
        }
      }
      await new Promise((r) => setTimeout(r, 1_000 * (tries + 1)));
      this.abortIfGone();
    }
  }

  /* ---------------- the work ---------------- */

  private async live(): Promise<void> {
    // What is called from the start of a run has all of it to work with.
    await Promise.resolve();
    try {
      if (this.phase === "run") await this.work();
      if (this.phase === "finish") await this.finish();
      if (this.phase === "apply") await this.apply();
      if (this.phase !== "ended") return;
      // Someone who is away hears of it, unless the next message goes on from here.
      // Work that went on to files is told of when that is done.
      const goesOn = this.goesOn || !!this.state.settled?.runs?.length;
      if (!goesOn) tellSoon(this.runner.app, this.id);
      await this.offerNext();
      await this.offerSkill();
      await this.goOn();
      if (goesOn && !this.state.next && !this.state.settled?.runs?.length) tellSoon(this.runner.app, this.id);
    } catch (err) {
      if (this.why === "lost" || this.why === "leave") return;
      this.runner.app.log.error(err, "a run of the assistant broke off");
      this.set({ status: "failed", ended: "failed", notices: [...this.state.notices, { kind: "error", text: "Something went wrong on the server, so this request was not finished. Ask again." }] });
      await this.keep({ phase: "ended", status: "failed" }).catch(() => {});
      tellSoon(this.runner.app, this.id);
    }
  }

  private async work(): Promise<void> {
    const { request: q, snapshot: from } = this;
    const long = setTimeout(() => this.leave("long"), this.runner.longest);
    long.unref();
    let how: "done" | "stopped" | "failed" = "done";
    try {
      if (from) {
        // Its last step is done again from the start, so what was half written goes. Messages that came in since stay.
        const read = new Set((from.added ?? []).map((a) => a.id));
        const lost = this.state.added.filter((a) => !read.has(a.id));
        this.record = { ...this.record, said: from.said, proposed: [...from.proposed], searched: from.searched || undefined, found: from.found, kept: from.kept, docs: from.docs, open: from.open, loose: from.loose, hid: from.hid, labelled: from.labelled };
        this.set({
          output: from.said, activity: from.activity, staged: [...from.proposed], added: from.added ?? [], live: null, searching: null, scanning: null, looking: false, waiting: false, held: null, opening: null, asks: null, running: null, where: null, question: null, nextSteps: [],
          queue: nowFirst([...lost.map(({ id: at, text }) => ({ id: at, text, now: true })), ...this.state.queue]),
        });
      } else {
        this.record = { said: "", proposed: [] };
        // After a break before its first step, it starts afresh: only what the person said since then is kept.
        this.set({ ...EMPTY_VIEW, used: q.used, queue: this.state.queue, held: null, opening: null, asks: null, running: null, where: null });
      }
      // On Re:Search the conversation is there from its first moment, so a page that is opened again finds this run by it.
      if (q.page || q.chat) void this.ensure(q.turns[0]?.ask ?? q.instruction);
      await this.lookUpRefs();
      if (!q.file && !this.state.tree) this.set({ tree: await this.api<DriveTree>(`/drive/tree${q.folderId ? `?folder=${encodeURIComponent(q.folderId)}` : ""}`) });
      if (q.file && !from) await this.copyFile();
      const tools = await this.toolbox();
      if (q.file) this.set({ file: { ...this.state.file!, basis: tools.basis?.() ?? "" } });
      const addon = q.addon && (await this.addon(q.addon));
      await runLoop({ ...this.host(tools), ...(addon ? { addon } : {}) }, this.input(), this.record, this.abort.signal, from ?? undefined);
      this.abort.signal.throwIfAborted();
    } catch (err) {
      this.abortIfGone();
      if (this.why === "stop") how = "stopped";
      else {
        how = "failed";
        const words = this.why === "long" ? "This took longer than a request may, so it was stopped. What it had until then is kept." : messageOf(err);
        if (!(err instanceof Refused || err instanceof Unfit) && !this.why && (inside(err) || !(err instanceof Error && /model|AI|request/i.test(err.message)))) this.runner.app.log.warn({ err }, "a request to the assistant failed");
        this.show("notices", (n) => [...n, { kind: "error", text: words, ...(err instanceof LookFirst && err.state !== "cannot" ? { look: [{ ...err.file, state: err.state }] } : {}) }]);
      }
    } finally {
      clearTimeout(long);
    }
    this.extra = { record: this.record, files: [...this.reading], how };
    await this.ending(how);
  }

  private input() {
    const q = this.request;
    return {
      module: (this.state.file && MODULE_OF[this.state.file.kind]) || ("drive" as const), fileId: q.file?.id ?? "", page: q.page, quick: q.quick, ...(q.chat ? { chat: true } : {}), instruction: q.instruction, ...(q.on ? { on: q.on } : {}), answering: q.answering, turns: q.turns, used: q.used, alsoScans: q.alsoScans, web: q.web, webChoice: q.webChoice,
      discover: q.discover, depth: q.depth, verdicts: new Map(q.verdicts), images: this.runner.pictures.has(this.id), allowed: this.said("allowed"), opens: this.said("opens"), handed: q.handed, ...(q.carried ? { carried: q.carried } : {}),
    };
  }
  /** The addon this chat belongs to. Its tools are called from here and nowhere else, as the person who asks. */
  private async addon(choice: AddonChoice): Promise<RunAddon> {
    const { user } = await this.person();
    const { tools, rules, skills, chosen } = await addonStep(user!, choice, { web: this.request.web });
    const apart = [SAVE_COUNTS_TOOL, FIND_DOCS_TOOL, READ_SKILL_TOOL, SAVE_SKILL_TOOL];
    const used = new Set<string>();
    return {
      choice,
      chosen,
      tools: new Set(tools.filter((t) => !apart.includes(t.name)).map((t) => t.name)),
      tokens: tokensOf(JSON.stringify(tools) + rules),
      rules,
      skills,
      ...(tools.some((t) => t.name === SAVE_SKILL_TOOL) ? { offerSkill: async (draft) => offerSkill((await this.person()).user!, this.state.research?.id ?? null, draft) } : {}),
      usedSkill: (skillId, worked) => {
        const first = !used.has(skillId);
        used.add(skillId);
        void noteUse(user!, skillId, { first, worked }).catch((err: unknown) => this.runner.app.log.warn({ err }, "the use of a skill could not be noted"));
      },
      mayRun: async (asks, signal) => {
        this.set({ asks });
        this.tell();
        const same = (ids: string[]) => ids.length === asks.length && asks.every((a) => ids.includes(a.id));
        const sure = asks.some((a) => a.sure);
        const yes = await this.wait<boolean>(signal, (w) => (w.say === "run" && same(w.ids) && (!w.yes || !sure || w.sure) ? w.yes : undefined));
        this.set({ asks: null });
        return yes;
      },
      ...(tools.some((t) => t.name === FIND_DOCS_TOOL)
        ? {
            docs: async (o, signal) => {
              const ctx = { ...(await this.person()), linkIds: [] };
              return findInDocs(ctx, { ...o, chat: this.state.research?.id ?? null, read: await docReader(ctx.user!), signal: signal ? AbortSignal.any([signal, this.abort.signal]) : this.abort.signal });
            },
          }
        : {}),
      run: async (name, asks, signal, next) => {
        const { user } = await this.person();
        this.set({ running: { ask: asks.id, on: asks.serverId, server: asks.server, command: asks.command } });
        try {
          return await callAddon(user!, choice.id, name, {}, { approved: asks, next, chat: this.state.research?.id ?? null, signal: AbortSignal.any([signal, this.abort.signal]) });
        } finally {
          this.set({ running: null });
        }
      },
      call: async (name, args, signal) => callAddon((await this.person()).user!, choice.id, name, args, { chat: await this.ensure(this.request.turns[0]?.ask ?? this.request.instruction), signal: AbortSignal.any([signal, this.abort.signal]) }),
    };
  }

  private said(what: "allowed" | "opens"): Set<string> {
    // What is allowed on the way is told to whoever watches, for the next request.
    const set = new Set(this.state[what] ?? []);
    const add = set.add.bind(set);
    set.add = (v) => {
      add(v);
      this.set({ [what]: [...set] });
      return set;
    };
    return set;
  }

  private host(tools: AgentTools): AgentHost {
    const research = () => this.state.research;
    const books = () => this.state.brought;
    const q = this.request;
    const change = (fn: (list: Brought[]) => Brought[]) => this.set({ brought: fn(this.state.brought) });
    return {
      tools: { ...tools, apply: () => {} },
      api: this.api,
      step: async (body, { signal, ...watch }) => {
        const reader = stepReader(watch);
        let failed: string | null = null;
        const stop = signal ? AbortSignal.any([signal, this.abort.signal]) : this.abort.signal;
        const ctx = await this.person();
        await runAgentStep(ctx, { ...body, jobId: this.jobId }, this.runner.app.log, (event) => {
          if (event.type === "error") failed ??= event.message;
          else reader.take(event);
        }, stop);
        stop.throwIfAborted();
        if (failed) throw new Error(failed);
        return reader.end();
      },
      show: this.show,
      now: (key) => this.state[key],
      status: async () => {
        const config = await this.api<AIPublicConfig>("/ai/config").catch(() => null);
        this.window = config?.contextTokens ?? null;
        return config;
      },
      attached: () => ({ ids: this.state.refs, info: this.refInfo }),
      // What it was given of their documentation counts as well: a search is checked against it.
      opened: () => [...new Set([...this.reading, ...[...q.turns.flatMap((t) => t.docs ?? []), ...(this.record.docs ?? [])].flatMap((d) => d.fileId ?? [])])],
      enoughScans: this.enough,
      madeFor: { current: "" },
      keeper: q.keep
        ? {
            get id() {
              return research()?.id ?? null;
            },
            get title() {
              return research()?.title ?? null;
            },
            fileId: q.file?.id ?? null,
            ensure: (ask) => this.ensure(q.turns[0]?.ask ?? ask),
            read: (ids) => ids.forEach((f) => this.reading.add(f)),
          }
        : null,
      brought: {
        ready: { current: Promise.resolve() },
        now: {
          get current() {
            return books();
          },
        },
        drop: (gone) => change((l) => l.filter((b) => b.id !== gone)),
        used: (ids) => change((l) => l.map((b) => (ids.includes(b.id) ? { ...b, fresh: false } : b))),
        byName: async (request, page, answering) => {
          const named = await researchByName(this.api, { request, page, answering, now: this.state.brought, own: this.state.research?.id });
          if (named.length > 1) return { which: named.slice(0, 4).map((r) => r.title) };
          const [one] = named;
          if (!one || this.state.brought.length >= MAX_BROUGHT) return {};
          const found: Brought = { id: one.id, title: one.title, sources: one.sources, fresh: true };
          change((l) => [...l, found]);
          return { found };
        },
      },
      person: q.person,
      tellChanges: async (o) => {
        const of = tools.changes?.() ?? "drive";
        return of === "drive" ? tellDriveChanges(this.api, o) : tellFileChanges(this.changeLog(of.fileId), of, o);
      },
      picture: async (fileId, side, most) => shrinkPicture(await this.picture(fileId), side, most),
      mayISearch: async (held, signal) => {
        this.set({ held });
        this.tell();
        const choice = await this.wait<HeldChoice>(signal, (w) => (w.say === "search" ? w.choice : undefined));
        this.set({ held: null });
        return choice ?? "skip";
      },
      mayIOpen: async (files, signal) => {
        this.set({ opening: files });
        this.tell();
        // Said twice, or late, an answer may be about files that were asked for before.
        const same = (ids: string[]) => ids.length === files.length && files.every((f) => ids.includes(f.id));
        const yes = await this.wait<boolean>(signal, (w) => (w.say === "open" && same(w.files) ? w.yes : undefined));
        this.set({ opening: null });
        return yes;
      },
      start: (ask, signal) => this.whereFrom(ask, signal),
      gate: async ({ reserve, signal }) => {
        await db.query("update ai_jobs set status = 'queued', context = $3, updated_at = now() where id = $1 and holder = $2", [this.jobId, this.runner.holder, Math.max(JOB_MIN_RESERVE, Math.round(reserve))]);
        this.set({ status: "queued" });
        while (!(await runAdmission(this.jobId, await jobLimits(modelContextTokens)))) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 2_000);
            signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
          });
          signal.throwIfAborted();
        }
        this.set({ status: "running" });
      },
      save: async (snapshot) => {
        this.snapshot = snapshot;
        await this.keep();
      },
    };
  }

  /** Where the person is. Their device says it, or they name a town; it stays in this run's memory only. */
  private async whereFrom(ask: MapAsk, signal: AbortSignal): Promise<NonNullable<MapView["from"]> | null> {
    let problem: string | undefined;
    try {
      while (!signal.aborted) {
        this.set({ where: { what: ask.of, exact: !!ask.route, ...(problem ? { problem } : {}) } });
        this.tell();
        const said = await this.wait(signal, (w) => (w.say === "where" ? w : undefined));
        if (said?.point) return { ...said.point, label: "", me: true };
        if (!said?.town) return null;
        const at = await findPlace(this.api, this.request.person.language, said.town);
        if (at) return { ...at, label: said.town, me: true };
        problem = `"${said.town}" was not found on the map. Try it with the country, or a larger town nearby.`;
      }
      return null;
    } finally {
      this.set({ where: null });
    }
  }

  /** The work is done, stopped or failed: what came of it, as the conversation keeps it. */
  private async ending(how: "done" | "stopped" | "failed"): Promise<void> {
    const { record, request: q } = this;
    const tools = await this.toolbox().catch(() => undefined);
    if (how === "done") {
      const changed = wordingChanged(q.instruction, record, q.handed);
      if (changed !== null) this.show("notices", (n) => [...n, { kind: "warn", text: `Check the wording: what you put in quotation marks (“${changed.slice(0, 60)}${changed.length > 60 ? "…" : ""}”) is not in the proposed changes word for word.` }]);
      if ((q.autoApply || q.handed === "apply") && record.proposed.length) this.set({ waits: mustWait(record, tools && { ...tools, apply: () => {} }, q.turns) });
    }
    const taken = this.state.added.filter((a) => a.when !== "next").map((a) => a.text);
    // Broken off in the middle of a step, what stands on the screen is what was said.
    if (how !== "done" && this.state.output.trim().length > record.said.trim().length) record.said = this.state.output;
    // In a chat the question stays even when nothing came of it, to be asked again.
    const turn: Turn | null = leftSomething(record) || q.chat
      ? turnOf(record, {
          key: this.turnKey, asked: q.instruction, ...(q.on ? { on: q.on } : {}), taken, outcome: record.proposed.length ? "pending" : "none", turns: q.turns, sourced: q.page || !!q.chat || (!q.file && !!this.state.research), done: how === "done",
          attached: this.state.refs.length > 0, outline: tools?.getInput().context,
        })
      : null;
    // What a stopped run had proposed until then can still be looked at, and made or discarded.
    this.set({ turn, staged: record.proposed, live: null, waiting: false, scanning: null, searching: null, looking: false, held: null, opening: null, asks: null, running: null, where: null, queue: this.state.queue.map((m) => ({ ...m, now: false })) });
    const spent = this.seconds;
    await this.keep({ phase: "finish" });
    this.set({ ended: how, seconds: spent });
    this.before = spent * 1000;
    await this.finish();
  }

  /** Whether approved or harmless changes go in without asking: only what the person set, and never what a person has to see. */
  private get goesIn(): boolean {
    const q = this.request;
    // Work for the assistants of files that are there already changes nothing yet: what they propose waits for the person.
    if (this.extra?.how === "done" && this.handsOnOnly) return true;
    return this.extra?.how === "done" && this.record.proposed.length > 0 && (q.autoApply || q.handed === "apply") && !this.state.waits && wordingChanged(q.instruction, this.record, q.handed) === null;
  }

  private get handsOnOnly(): boolean {
    const { tree, staged } = this.state;
    if (!tree || !staged.length || staged.some((s) => s.call.name !== CONTINUE_IN_FILE_TOOL)) return false;
    try {
      const plan = this.tools(tree).plan(staged.map((s) => s.call));
      return !plan.ops.length && plan.handoffs.length > 0 && plan.handoffs.every((h) => SERVER_KINDS.includes(h.kind as FileKind));
    } catch {
      return false;
    }
  }

  /** Saves the answer. Done again after a break, it changes nothing. */
  private async finish(): Promise<void> {
    if (this.phase === "ended" || this.phase === "apply") return;
    const how = this.extra?.how ?? "done";
    this.set({ ended: how });
    await this.saveTurn();
    if (this.goesIn) return void (await this.keep({ phase: "apply", status: "running" }));
    const { question, staged } = this.state;
    const status: AIJobStatus = question ? "asking" : staged.length ? "review" : how;
    await this.keep({ phase: "ended", status });
  }

  /** Makes the approved changes. Every step is written down before and after, so none is done twice. */
  private async apply(): Promise<void> {
    if (this.request.file) return this.applyInFile();
    const { tree, staged } = this.state;
    if (!tree || !staged.length) return void (await this.keep({ phase: "ended", status: "done" }));
    const plan = this.tools(tree).plan(staged.map((s) => s.call));
    const real = new Map<string, string>();
    this.log ??= { next: 0, real: {}, undo: [] };
    try {
      const undo = await runDriveOps({ api: this.api, docState: docStateFromMarkdown }, plan.ops, {
        real, by: "assistant", log: this.log, newId: () => id(16),
        save: async (log) => {
          const rows = await db.query("update ai_runs set log = $3::jsonb, beat_at = now(), updated_at = now() where id = $1 and holder = $2 returning id", [this.id, this.runner.holder, clean(log)]);
          if (!rows.length) this.leave("lost");
          this.abortIfGone();
        },
      });
      const { file, handoffs: handed } = madeBy(plan, real);
      const did = staged.map((s) => s.summary);
      if (!this.log.told) {
        // The task hears of it in the same moment as it is noted that it did, so a break in between changes nothing.
        const log: Log = { ...this.log, told: true };
        await db.tx(async (query) => {
          const rows = await query("update ai_runs set log = $3::jsonb where id = $1 and holder = $2 returning id", [this.id, this.runner.holder, clean(log)]);
          if (rows.length) await addOutcome(query, this.jobId, { did, file, steps: undo });
        });
        this.log = log;
      }
      // What was made and the research it comes from lead to each other.
      const madeFrom = [...new Set([...(this.state.research ? [this.state.research.id] : []), ...this.state.brought.map((b) => b.id)])];
      for (const [fileId, written] of [...(file ? [[file.id, true] as const] : []), ...handed.map((h) => [h.id, false] as const)]) {
        for (const r of madeFrom) await this.api(`/research/${r}/made`, { body: { fileId, written } }).catch(() => {});
      }
      const on = await this.handOn(handed);
      this.set({ staged: [], waits: null, settled: { kind: "applied", items: did, file, ...on }, ...(this.state.turn ? { turn: { ...this.state.turn, outcome: "applied" } } : {}) });
      this.log = null;
      await this.saveTurn();
      await this.keep({ phase: "ended", status: "done" });
    } catch (err) {
      this.abortIfGone();
      const made = this.log?.next ?? 0;
      this.show("notices", (n) => [...n, { kind: "error", text: `Could not apply the changes: ${messageOf(err)}${made ? ` ${made} of ${plan.ops.length} steps were made; applying again goes on from there.` : ""}` }]);
      await this.keep({ phase: "ended", status: "review" });
    }
  }

  /**
   * Makes the approved changes in the file. The change to the document is worked out on the copy the request went by, with
   * all that was changed since, and written down; then it is made. Made a second time it changes nothing.
   */
  private async applyInFile(): Promise<void> {
    const { staged } = this.state;
    if (!staged.length) return void (await this.keep({ phase: "ended", status: "done" }));
    const calls = staged.map((s) => s.call);
    const [own, others] = [calls.filter((c) => !isFileStep(c)), calls.filter(isFileStep)];
    const did = staged.map((s) => s.summary);
    this.log ??= { next: 0, real: {}, undo: [] };
    const write = async (more: Partial<Log>) => {
      this.log = { ...this.log!, ...more };
      const rows = await db.query("update ai_runs set log = $3::jsonb, beat_at = now(), updated_at = now() where id = $1 and holder = $2 returning id", [this.id, this.runner.holder, clean(this.log)]);
      if (!rows.length) this.leave("lost");
      this.abortIfGone();
    };
    try {
      const { file } = await this.fileNow();
      const work = await this.fileWork();
      if (own.length && !this.log.undo.length) {
        let shapes: Pick<Awaited<ReturnType<FileWork["workOut"]>>, "before" | "after"> | null = null;
        if (!this.log.edit) {
          const now = await documentNow(file.id);
          if (now.epoch !== (await this.baseEpoch())) throw new Unfit(REPLACED);
          const { update, notes, ...rest } = await work.workOut(now.state, own);
          shapes = rest;
          if (notes.length) this.show("notices", (n) => [...n, ...notes.map((text) => ({ kind: "warn" as const, text }))]);
          await write({ edit: { epoch: now.epoch, version: id(), update: Buffer.from(update).toString("base64") } });
        }
        const edit = this.log.edit!;
        const line = jobRequestLine(this.request.instruction);
        if (!(await mergeEdit(file.id, this.userId, { epoch: edit.epoch, version: edit.version, update: Buffer.from(edit.update, "base64"), label: `${BEFORE_ASSISTANT}${line ? `: ${line.slice(0, 120)}` : "'s changes"}` }))) {
          await write({ edit: undefined });
          throw new Unfit(REPLACED);
        }
        await write({ undo: [{ op: "revert", id: file.id, version: edit.version }], next: 1 });
        if (shapes?.before && shapes.after) {
          const log = this.changeLog(file.id);
          void log.look(shapes.before);
          await log.look(shapes.after, { ask: this.request.instruction, did });
        }
      }
      const steps = work.tools.otherSteps(others);
      for (const [i, step] of steps.entries()) {
        const there = this.log.made?.[i];
        if (there && "name" in there) continue;
        const wanted = there?.id ?? id();
        const before = this.log.made?.slice(0, i) ?? [];
        if (!there) await write({ made: [...before, { id: wanted }] });
        const made = await step.run(wanted);
        await write({ made: [...before, made], undo: [{ op: "trash", id: made.id }, ...this.log.undo] });
      }
      const made = (this.log.made ?? []).filter((m): m is MadeFile => "name" in m);
      const [one] = made;
      const opens = made.length === 1 && !one!.text ? { id: one!.id, kind: one!.kind, name: one!.name, ...(one!.translate ? { translate: true as const } : {}) } : null;
      if (!this.log.told) {
        const log: Log = { ...this.log, told: true };
        await db.tx(async (query) => {
          const rows = await query("update ai_runs set log = $3::jsonb where id = $1 and holder = $2 returning id", [this.id, this.runner.holder, clean(log)]);
          if (rows.length) await addOutcome(query, this.jobId, { did, file: opens, steps: log.undo });
        });
        this.log = log;
      }
      const on = await this.handOn(made.filter((m) => m.text));
      this.set({ staged: [], waits: null, settled: { kind: "applied", items: did, file: opens, ...on }, ...(this.state.turn ? { turn: { ...this.state.turn, outcome: "applied" } } : {}) });
      this.log = null;
      await this.saveTurn();
      await this.keep({ phase: "ended", status: "done" });
    } catch (err) {
      this.abortIfGone();
      const some = this.log?.undo.length ? " What was made until then stays; applying again goes on from there." : "";
      this.show("notices", (n) => [...n, { kind: "error", text: `Could not apply the changes: ${messageOf(err)}${some}` }]);
      await this.keep({ phase: "ended", status: "review" });
    }
  }

  /** Work for the assistants of other files: begun here where this server can be that assistant. The rest waits for a browser. */
  private async handOn(list: Handoff[]): Promise<{ handoffs: Handoff[]; runs?: FileRun[] }> {
    const { request: q } = this;
    const handoffs: Handoff[] = [];
    const runs: FileRun[] = [];
    const carried = carriedOf(this.record);
    for (const { id: fileId, kind, name, text } of list) {
      const made = !SERVER_KINDS.includes(kind) ? null : await this.runner.ask(this.userId, this.links, {
        key: `h:${this.id}:${fileId}`.slice(0, 64), folderId: null, file: { id: fileId }, from: { run: q.from?.run ?? this.id, research: q.from ? q.from.research : (this.state.research?.id ?? null) },
        title: name, page: false, quick: false, instruction: text, answering: null, turns: [], used: 0, refs: [], alsoScans: [], web: q.web, webChoice: q.webChoice, discover: q.discover, depth: q.depth, verdicts: [], allowed: [],
        // Whatever the person set, they look at what is done in a file before it is.
        handed: "review", ...(carried ? { carried } : {}), autoApply: false, research: null, keep: q.keep, brought: [], person: q.person,
      }).catch((err: unknown) => (this.runner.app.log.warn({ err }, "work for a file could not be begun"), null));
      if (made) runs.push({ run: made.id, job: made.job, file: { id: fileId, kind, name } });
      else handoffs.push({ id: fileId, kind, name, text, ...(carried ? { carried } : {}) });
    }
    return { handoffs, ...(runs.length ? { runs } : {}) };
  }

  /** What could be asked next, once the answer is there. */
  private async offerNext(): Promise<void> {
    const { askNext } = this.record;
    if (!askNext || this.record.question || this.state.queue.length || this.after.signal.aborted || this.state.ended !== "done") return;
    const items = await askNext(this.after.signal).catch(() => [] as string[]);
    if (this.after.signal.aborted || !items.length) return;
    this.set({ nextSteps: items, ...(this.state.turn ? { turn: { ...this.state.turn, offered: items } } : {}) });
    await this.saveTurn();
    await this.keep();
  }

  /** Whether how it was done is worth keeping, asked once everything else is there. */
  private async offerSkill(): Promise<void> {
    const { askSkill } = this.record;
    if (!askSkill || this.record.question || this.state.queue.length || this.after.signal.aborted || this.state.ended !== "done" || !this.state.turn) return;
    const skill = await askSkill(this.after.signal).catch(() => null);
    if (!skill || !this.state.turn) return;
    this.set({ turn: { ...this.state.turn, skill } });
    await this.saveTurn();
    await this.keep();
  }

  /** The next message in the queue is asked as soon as nothing here waits on the person. */
  private get goesOn(): boolean {
    const s = this.state;
    return !!s.queue.length && s.ended === "done" && !s.question && !s.staged.length && !s.next;
  }
  private async goOn(): Promise<void> {
    if (!this.goesOn) return;
    const [first, ...rest] = this.state.queue as [QueuedMessage, ...QueuedMessage[]];
    // Refused, as when too much is going on already: it stays in the queue, for the person to send on.
    const next = await this.runner.follow(this.id, first.text, { queue: rest, key: `q:${this.id}:${first.id}`.slice(0, 64) }).catch(() => null);
    if (!next) return;
    this.set({ next, queue: [] });
    await this.keep();
  }

  /** The work for new files' own assistants was started by someone who watches. */
  handedOver(): void {
    if (this.state.settled) this.set({ settled: { ...this.state.settled, handoffs: [] } });
  }

  /** Whoever watches hears the last of it, unless it is for another server to say. */
  lastWords(): void {
    if (this.why !== "lost" && this.why !== "leave") this.tell();
  }
}

export class Runner {
  /** Names this server in the lease; another start is another one. */
  readonly holder = `${SERVER_HOLDER}${id(9)}`;
  private readonly active = new Map<string, Run>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  /** Open connections of people who watch: how to end one, and how to have it look at its run again. */
  readonly guests = new Set<{ runId: string; end: () => void; look: () => void }>();
  /** Pictures that came with a request, by its run. Only ever in memory: after a restart it goes on without. */
  readonly pictures = new Map<string, string[]>();
  patience = PATIENCE_MS;
  longest = LONGEST_MS;

  constructor(readonly app: FastifyInstance) {}

  get(runId: string): Run | undefined {
    return this.active.get(runId);
  }

  /** Picks up what an earlier start left, and keeps the lease on what runs here. */
  async open(): Promise<void> {
    // The built-in database is open in one place only: whatever had these runs before is gone.
    if (!config.databaseUrl) await db.query("update ai_runs set holder = null where phase <> 'ended'");
    await this.pickUp();
    this.timer = setInterval(() => void this.beat().catch((err) => this.app.log.warn({ err }, "the assistant's runs could not be looked after")), BEAT_MS);
    this.timer.unref();
  }

  /** Lets go of everything, so that the next start, or another server, goes on with it at once. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    const runs = [...this.active.values()];
    for (const r of runs) r.leave("leave");
    for (const g of this.guests) g.end();
    await Promise.race([Promise.allSettled(runs.map((r) => r.over)), new Promise((r) => setTimeout(r, 5_000).unref())]);
    await db.query("update ai_runs set holder = null where holder = $1", [this.holder]).catch(() => {});
  }
  /** For tests: gone from one moment to the next, as in a crash. */
  vanish(): void {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    for (const r of this.active.values()) r.leave("leave");
  }

  private start(row: RunRow): void {
    if (this.closed || this.active.has(row.id)) return;
    const run = new Run(this, row);
    this.active.set(row.id, run);
    this.nudge(row.id);
    void run.over.then(() => {
      run.lastWords();
      this.active.delete(row.id);
    });
  }

  private async pickUp(): Promise<void> {
    if (this.closed) return;
    const rows = await db.query<RunRow>(
      `update ai_runs set holder = $1, beat_at = now(), words = '[]'::jsonb from (
         select id as pick, words as said from ai_runs where phase <> 'ended' and (holder is null or beat_at < now() - interval '${LEASE}') order by created_at limit 20 for update skip locked
       ) p where ai_runs.id = p.pick returning ai_runs.*, p.said as words_said`,
      [this.holder],
    );
    for (const row of rows as (RunRow & { words_said: RunWord[] })[]) {
      await db.query("update ai_jobs set holder = $2, beat_at = now() where id = $1", [row.job_id, this.holder]);
      this.start({ ...row, words: row.words_said });
    }
  }

  private async beat(): Promise<void> {
    if (this.closed) return;
    const ids = [...this.active.values()].map((r) => r.id);
    if (ids.length) {
      const rows = await db.query<{ id: string; said: RunWord[]; stop: boolean; off: boolean }>(
        `update ai_runs r set beat_at = now(), words = '[]'::jsonb from (
           select a.id as pick, a.words as said, j.stop_requested as stop, u.disabled_at is not null as off
           from ai_runs a join ai_jobs j on j.id = a.job_id join users u on u.id = a.user_id where a.id = any($1::text[]) and a.holder = $2 for update of a
         ) p where r.id = p.pick returning r.id, p.said, p.stop, p.off`,
        [ids, this.holder],
      );
      await db.query("update ai_jobs set beat_at = now() where holder = $1 and status in ('running', 'queued')", [this.holder]);
      for (const row of rows) {
        const run = this.active.get(row.id);
        if (row.off || row.stop) run?.leave("stop");
        for (const word of row.said) run?.hear(word);
      }
      const kept = new Set(rows.map((r) => r.id));
      const open = await db.query<{ id: string; phase: Phase }>("select id, phase from ai_runs where id = any($1::text[])", [ids]);
      const ended = new Set(open.filter((r) => r.phase === "ended").map((r) => r.id));
      // Not ours any more, and not because it ended: another server has it, or it was deleted.
      for (const one of ids) if (!kept.has(one) && !ended.has(one)) this.active.get(one)?.leave("lost");
    }
    await this.pickUp();
  }

  /** Writes a request down and starts on it. The same key again gives the run there is. */
  async ask(userId: string, linkIds: string[], { pictures, ...asked }: RunRequest): Promise<{ id: string; job: string }> {
    let q: RunRequest = asked;
    const same = () => db.query<{ id: string; job_id: string }>("select id, job_id from ai_runs where user_id = $1 and client_key = $2", [userId, q.key]);
    const [there] = await same();
    if (there) return { id: there.id, job: there.job_id };
    if (this.closed) throw new HttpError(503, "The server is restarting. Try again in a moment.");
    const [busy] = await db.query<{ n: number }>("select count(*)::int as n from ai_runs where user_id = $1 and phase <> 'ended'", [userId]);
    if (busy!.n >= MOST_AT_ONCE) throw new HttpError(429, TOO_MANY);
    // Requests are kept for a while after they end, so that a phone finds them again. Whoever fills the disk with them waits.
    const [kept] = await db.query<{ bytes: number }>("select coalesce(sum(pg_column_size(request) + coalesce(pg_column_size(view), 0) + coalesce(pg_column_size(snapshot), 0)), 0)::float8 as bytes from ai_runs where user_id = $1", [userId]);
    if (kept!.bytes > MOST_KEPT_BYTES) throw new HttpError(429, "Your recent requests take up too much room. They are cleared away after a week; ask with less text until then.");
    // The next question in a conversation: what could have been asked next is not wanted any more.
    for (const r of this.active.values()) if (r.userId === userId && r.state.ended && ((q.research && r.state.research?.id === q.research) || r.id === q.previous)) r.after.abort();
    // The changes that the last request proposed go away with this one: nothing there waits on the person any more.
    if (q.previous) {
      await db.query("update ai_jobs set status = 'done', updated_at = now() where status = 'review' and id <> $3 and id = (select job_id from ai_runs where id = $1 and user_id = $2 and phase = 'ended')", [q.previous, userId, q.continue ?? ""]);
    }
    if (q.chat && !q.file) q = await this.inPlace(userId, q);
    const file = q.file && (await this.fileFor(userId, linkIds, q.file.id));
    if (file) q = { ...q, folderId: null, page: false, quick: false, chat: undefined, addon: undefined, title: file.name, ...(await this.researchOf(userId, file.id, q)) };
    const runId = id();
    const reserve = Math.max(JOB_MIN_RESERVE, Math.round(q.used));
    const made = await db.tx(async (query) => {
      // One at a time for each person, so that many sent at the same moment are counted as well.
      await query("select pg_advisory_xact_lock(hashtext($1))", [`ask:${userId}`]);
      const [open] = await query<{ n: number; twice: boolean }>("select count(*) filter (where phase <> 'ended')::int as n, coalesce(bool_or(client_key = $2), false) as twice from ai_runs where user_id = $1", [userId, q.key]);
      if (open!.twice) throw new Error("asked twice");
      if (open!.n >= MOST_AT_ONCE) throw new HttpError(429, TOO_MANY);
      let jobId: string | null = null;
      if (q.continue) {
        const rows = await query<{ id: string }>(
          `update ai_jobs set status = 'queued', holder = $3, beat_at = now(), queued_at = now(), updated_at = now(), stop_requested = false, answer = null, seen_at = null, cleared_at = null,
             context = greatest(context, $4), live = '{}'::jsonb where id = $1 and user_id = $2 and status not in ('running', 'queued') returning id`,
          [q.continue, userId, this.holder, reserve],
        );
        jobId = rows[0]?.id ?? null;
      }
      if (!jobId) {
        jobId = id();
        await query("insert into ai_jobs (id, user_id, module, file_id, title, request, status, context, holder) values ($1,$2,$8,$3,$4,$5,'queued',$6,$7)", [
          jobId, userId, file?.id ?? q.folderId, q.title.trim().slice(0, 300) || "My Drive", jobRequestLine(q.instruction) || "A request", reserve, this.holder, (file && MODULE_OF[file.kind]) || "drive",
        ]);
      }
      const view: RunState = {
        ...EMPTY_VIEW, id: runId, job: jobId, status: "queued", seconds: 0, next: null, title: q.title, asked: { text: q.instruction, answering: q.answering }, turns: q.turns, turn: null, ended: null, waits: null, tree: null,
        folderId: q.folderId, ...(file ? { file: { id: file.id, kind: file.kind, name: file.name, basis: "" } } : {}), ...(q.from ? { from: q.from } : {}), refs: q.refs, allowed: q.allowed, opens: q.opens ?? [], page: q.page, quick: q.quick, ...(q.chat ? { chat: true } : {}), ...(q.addon ? { addon: q.addon } : {}), research: q.research ? { id: q.research, title: researchTitle(q.turns[0]?.ask ?? q.instruction) } : null, problem: null,
        brought: q.brought, held: null, opening: null, asks: null, running: null, where: null, effects: [], settled: null, used: q.used, queue: (q.queue ?? []).map((m) => ({ ...m, now: false })),
      };
      if (q.research) {
        const [row] = await query<{ title: string }>("select title from research where id = $1 and user_id = $2", [q.research, userId]);
        if (!row) throw new HttpError(404, "That research is gone");
        view.research!.title = row.title;
        // What was given to the conversation earlier stays given, also when it was opened again in the meantime.
        const given = await query<{ file_id: string }>("select distinct file_id from research_sources where research_id = $1 and given and file_id is not null and deleted_at is null limit 1000", [q.research]);
        view.opens = [...new Set([...view.opens, ...given.map((g) => g.file_id)])].slice(0, 1_000);
      }
      const rows = await query<RunRow>(
        `insert into ai_runs (id, job_id, user_id, client_key, turn_key, phase, request, links, view, n, holder) values ($1,$2,$3,$4,$5,'run',$6::jsonb,$7::jsonb,$8::jsonb,$9,$10)
         on conflict (user_id, client_key) do nothing returning *`,
        [runId, jobId, userId, q.key, newKey(), clean(q), JSON.stringify(linkIds), clean(view), Date.now(), this.holder],
      );
      // Sent twice at the same moment: the other one is the run, and this task was never there.
      if (!rows[0]) throw new Error("asked twice");
      return rows[0];
    }).catch(async (err) => {
      if ((err as Error).message !== "asked twice") throw err;
      return null;
    });
    if (!made) {
      const [row] = await same();
      return { id: row!.id, job: row!.job_id };
    }
    if (pictures?.length && file) this.pictures.set(made.id, pictures);
    this.start(made);
    // Whoever still looks at the request before it goes along to this one, on every device.
    if (q.previous) {
      const [old] = await db.query<{ staged: boolean }>("select jsonb_array_length(view->'staged') > 0 as staged from ai_runs where id = $1 and user_id = $2 and phase = 'ended' and view->>'next' is null", [q.previous, userId]);
      if (old) await this.mark(q.previous, { next: made.id, queue: [], ...(old.staged ? { staged: [], waits: null, status: "done" as const } : {}) });
    }
    return { id: made.id, job: made.job_id };
  }

  private async whoIs(userId: string): Promise<{ user: User }> {
    const [row] = await db.query("select * from users where id = $1 and disabled_at is null", [userId]);
    if (!row) throw new HttpError(401, "This account is switched off");
    return { user: await toUser(row) };
  }

  /** The file a request is about, if this person may have it changed and this server can. */
  private async fileFor(userId: string, linkIds: string[], fileId: string): Promise<FileRow> {
    const { file } = await editable({ ...(await this.whoIs(userId)), linkIds, run: true }, fileId);
    if (!SERVER_KINDS.includes(file.kind)) throw new HttpError(400, "The assistant does not work on this kind of file on the server");
    return file;
  }

  /** What was looked up for this file before, and research that goes with it. A browser that asks has told it already. */
  private async researchOf(userId: string, fileId: string, q: RunRequest): Promise<Pick<RunRequest, "research" | "brought">> {
    if (q.research || !q.keep) return { research: q.research, brought: q.brought };
    const all = await fileResearch(userId, fileId);
    const more = q.from && !q.brought.length ? all.filter((r) => !r.own).slice(-MAX_BROUGHT).map((r): Brought => ({ id: r.id, title: r.title, sources: r.sources, fresh: !r.written })) : q.brought;
    return { research: all.find((r) => r.own)?.id ?? null, brought: more };
  }

  /**
   * Fits a request into the chat it is asked in. A phone sends only what is new: what was said before is known here. A
   * quick question that is gone on with becomes a chat, and a chat in which research is asked for becomes research.
   */
  private async inPlace(userId: string, q: RunRequest): Promise<RunRequest> {
    const [row] = q.research ? await db.query<{ quick: boolean; kind: string; addon: ChatAddon | null; addon_on: string | null; addon_some: string[] | null }>("select quick, kind, addon, addon_on, addon_some from research where id = $1 and user_id = $2", [q.research, userId]) : [];
    // A chat belongs to an addon from its first question on or never. Another server may be chosen at any time.
    if (row) q = { ...q, addon: row.addon ? q.addon?.id === row.addon ? q.addon : { id: row.addon, on: row.addon_on, ...(row.addon_some ? { some: row.addon_some } : {}) } : undefined };
    if (q.addon) {
      const { user } = await this.whoIs(userId);
      if (!(await mayUse(user, q.addon.id))) throw new HttpError(403, "Sys:Admin is switched off, or you may not use it any more. Ask an admin of this workspace.");
      // What a server says was partly written by strangers, so nothing in such a chat is applied unseen.
      q = { ...q, page: false, quick: false, autoApply: false, handed: null };
      const { on, some } = q.addon!;
      if (row && (on !== row.addon_on || String(some ?? "") !== String(row.addon_some ?? ""))) await db.query("update research set addon_on = $2, addon_some = $3::jsonb where id = $1", [q.research, on, some ? JSON.stringify(some) : null]);
    }
    if (!q.page && row?.quick) await db.query("update research set quick = false, kind = 'chat' where id = $1", [q.research]);
    if (q.page && !q.quick && row?.kind === "chat") await db.query("update research set kind = 'research' where id = $1", [q.research]);
    if (q.turns.length) return q;
    const turns: Turn[] = row ? (await db.query<{ key: string; turn: Turn }>("select key, turn from research_turns where research_id = $1 order by n", [q.research])).map((t) => ({ ...t.turn, key: t.key })) : [];
    // Where nothing is kept, or the last answer could not be, the run before this one still has it.
    const [last] = q.previous ? await db.query<{ view: RunState }>("select view from ai_runs where id = $1 and user_id = $2", [q.previous, userId]) : [];
    const same = last && (last.view.research?.id ?? null) === q.research;
    if (same) for (const t of [...last.view.turns, ...(last.view.turn ? [last.view.turn] : [])]) if (t.key && !turns.some((k) => k.key === t.key)) turns.push(t);
    return { ...q, turns };
  }

  /** Asks the next thing in the conversation of a run that ended: the answer to its question, or a message that waited. */
  async follow(runId: string, text: string, o: { queue?: QueuedMessage[]; key: string }): Promise<string> {
    const active = this.active.get(runId);
    const [row] = await db.query<RunRow>("select * from ai_runs where id = $1", [runId]);
    if (!row) throw new HttpError(404, "That request is gone");
    const s = active?.state ?? row.view;
    const { continue: _one, previous: _two, carried: _three, on: _four, ...q } = row.request;
    const { id: next } = await this.ask(row.user_id, row.links, {
      ...q, key: o.key, instruction: text, answering: s.question?.text ?? null, turns: [...q.turns, ...(s.turn ? [s.turn] : [])], used: s.used, refs: s.refs, allowed: s.allowed, opens: s.opens ?? [], handed: null, research: s.research?.id ?? null,
      brought: s.brought, queue: o.queue ?? s.queue, ...(s.question ? { continue: row.job_id } : {}),
    });
    return next;
  }

  /* ---------------- what the person asks of a run ---------------- */

  private async own(userId: string, runId: string): Promise<RunRow & { holder: string | null }> {
    const [row] = await db.query<RunRow & { holder: string | null }>("select * from ai_runs where id = $1 and user_id = $2", [runId, userId]);
    if (!row) throw new HttpError(404, "That request is gone");
    return row;
  }

  async stop(userId: string, runId: string): Promise<void> {
    const row = await this.own(userId, runId);
    const here = this.active.get(runId);
    // Changes that were approved are made to the end: half of them would be worse than all.
    if (row.phase === "apply") return;
    if (row.phase !== "ended") {
      await db.query("update ai_jobs set stop_requested = true where id = $1", [row.job_id]);
      here?.leave("stop");
    } else here?.after.abort();
  }

  /** Whether a command waits there that takes more than a tap. */
  async wantsSure(userId: string, runId: string): Promise<boolean> {
    const row = await this.own(userId, runId);
    return !!(this.active.get(runId)?.state ?? row.view).asks?.some((a) => a.sure);
  }

  async say(userId: string, runId: string, word: RunWord): Promise<void> {
    const row = await this.own(userId, runId);
    if (row.phase === "ended") {
      // What still waits behind a question or changes may be taken out until those are dealt with.
      if (word.say === "unqueue" && !row.view.next) return void (await this.mark(runId, { queue: row.view.queue.filter((m) => m.id !== word.id) }));
      throw new HttpError(409, "That request is done already");
    }
    const here = this.active.get(runId);
    if (here) here.hear(word);
    // Where someone is, is not written down, not even on its way to another server.
    else if (word.say === "where" && word.point) throw new HttpError(409, "Try again in a moment, or type a town");
    else await db.query("update ai_runs set words = words || $2::jsonb where id = $1 and jsonb_array_length(words) < 100", [runId, clean([word])]);
    // Written down before the person hears it has arrived, so a restart does not lose it.
    if (here && (word.say === "message" || word.say === "unqueue")) {
      await db.query("update ai_runs set view = view || jsonb_build_object('queue', $3::jsonb, 'refs', $4::jsonb, 'brought', $5::jsonb) where id = $1 and holder = $2", [runId, this.holder, clean(here.state.queue), clean(here.state.refs), clean(here.state.brought)]);
    }
  }

  async reply(userId: string, runId: string, text: string): Promise<string> {
    const row = await this.own(userId, runId);
    if (row.phase !== "ended" || !row.view.question) throw new HttpError(409, "The assistant is not waiting for an answer");
    if (row.view.next) return row.view.next;
    // Answered on two devices at once, the first answer counts.
    const next = await this.follow(runId, text, { key: `a:${runId}` });
    await this.mark(runId, { next, queue: [] });
    return next;
  }

  async decide(userId: string, runId: string, apply: boolean): Promise<void> {
    const row = await this.own(userId, runId);
    if (row.view.settled) return;
    if (row.phase === "apply") return;
    if (row.phase !== "ended" || !row.view.staged.length) throw new HttpError(409, "There are no changes to decide on");
    if (apply) {
      // One start only, however often and wherever it is pressed.
      const [mine] = await db.query<RunRow>("update ai_runs set phase = 'apply', holder = $2, beat_at = now(), updated_at = now(), view = jsonb_set(view, '{status}', '\"running\"') where id = $1 and phase = 'ended' returning *", [runId, this.holder]);
      if (!mine) return;
      await db.query("update ai_jobs set status = 'running', holder = $2, beat_at = now(), queued_at = now(), updated_at = now() where id = $1", [row.job_id, this.holder]);
      const before = this.active.get(runId);
      before?.after.abort();
      await before?.over;
      this.start(mine);
      return;
    }
    const { staged, turn, research } = row.view;
    await db.query("delete from ai_run_files where run_id = $1", [runId]);
    const settled: RunState["settled"] = { kind: "discarded", items: staged.map((s) => s.summary), file: null, handoffs: [] };
    if (!(await this.mark(runId, { staged: [], waits: null, settled, status: "done", ...(turn ? { turn: { ...turn, outcome: "discarded" } } : {}) }))) return;
    // Part of the changes may have been made before something went wrong: what takes them back stays with the task.
    const undo = row.log?.undo.length ? row.log.undo : null;
    const as = actAs(userId, []);
    try {
      const put = (url: string, body: object) => this.app.inject({ method: "PUT", url: `/api${url}`, headers: { [RUN_HEADER]: as.token }, payload: body });
      if (undo) await addOutcome(db.query, row.job_id, { did: [`${undo.length} ${undo.length === 1 ? "step" : "steps"} of the changes, before the rest was discarded`], file: null, steps: undo });
      if (turn && research) {
        const { key, ...rest } = turn;
        await put(`/research/${research.id}/turns/${key}`, { turn: { ...rest, outcome: "discarded" } });
      }
    } finally {
      as.end();
    }
    await db.query("update ai_jobs set status = 'done', updated_at = now(), seen_at = now(), live = live || '{\"staged\":0}'::jsonb where id = $1", [row.job_id]);
  }

  /**
   * The work for other files' assistants that could not be begun here, given out once: the first browser that sees it
   * starts them, whether it watched the changes being made or came later.
   */
  async takeHandoffs(userId: string, runId: string): Promise<Handoff[]> {
    await this.own(userId, runId);
    const [row] = await db.query<{ list: Handoff[] }>(
      `update ai_runs set view = jsonb_set(view, '{settled,handoffs}', '[]'), n = greatest(n + 1, $2), updated_at = now() from (
         select id as pick, view #> '{settled,handoffs}' as list from ai_runs where id = $1 for update
       ) p where id = p.pick and phase = 'ended' and jsonb_typeof(p.list) = 'array' and p.list <> '[]' returning p.list`,
      [runId, Date.now()],
    );
    if (!row) return [];
    this.active.get(runId)?.handedOver();
    this.nudge(runId);
    return row.list;
  }

  /** The request in a conversation that is still worked on, or waits for the person. */
  async openIn(userId: string, research: string): Promise<string | null> {
    const [row] = await db.query<{ id: string }>(
      `select id from ai_runs where user_id = $1 and view #>> '{research,id}' = $2 and view->'file' is null and view->>'next' is null and (phase <> 'ended' or view->>'status' in ('asking', 'review'))
       order by created_at desc limit 1`,
      [userId, research],
    );
    return row?.id ?? null;
  }

  /**
   * The request in a file that is still worked on or waits for the person, or whose end they have not seen yet. A new
   * one of theirs elsewhere comes first.
   */
  async openInFile(userId: string, fileId: string): Promise<string | null> {
    const [row] = await db.query<{ id: string; open: boolean }>(
      `select id, phase <> 'ended' or view->>'status' in ('asking', 'review') or looked_at is null as open
       from ai_runs where user_id = $1 and view #>> '{file,id}' = $2 and view->>'next' is null order by created_at desc limit 1`,
      [userId, fileId],
    );
    return row?.open ? row.id : null;
  }

  /** What a chat handed to the assistants of files and is not over yet, with the number of the question it came from. */
  async handedIn(userId: string, research: string): Promise<{ at: number; run: FileRun }[]> {
    const rows = await db.query<{ at: number; run: string; job: string; file: FileRun["file"] }>(
      `select coalesce(jsonb_array_length(p.view->'turns'), 0) as at, r.id as run, r.job_id as job, r.view->'file' as file
       from ai_runs r join ai_runs p on p.id = r.view #>> '{from,run}' and p.user_id = r.user_id
       where r.user_id = $1 and r.view #>> '{from,research}' = $2 and r.view->>'next' is null and (r.phase <> 'ended' or r.view->>'status' in ('asking', 'review')) order by r.created_at`,
      [userId, research],
    );
    return rows.map(({ at, run, job, file: { id, kind, name } }) => ({ at, run: { run, job, file: { id, kind, name } } }));
  }

  /** Changes what there is to see of a run that ended. False when it was not one any more. */
  private async mark(runId: string, next: Partial<RunState>): Promise<boolean> {
    const rows = await db.query("update ai_runs set view = view || $2::jsonb, n = greatest(n + 1, $3), updated_at = now() where id = $1 and phase = 'ended' returning id", [runId, clean(next), Date.now()]);
    if (rows.length) this.nudge(runId);
    return rows.length > 0;
  }
  private nudge(runId: string): void {
    for (const g of this.guests) if (g.runId === runId) g.look();
  }

  async belongs(userId: string, runId: string): Promise<boolean> {
    return (await db.query("select 1 from ai_runs where id = $1 and user_id = $2", [runId, userId])).length > 0;
  }
  /** A run as it is written down, for when it does not run here. */
  async written(runId: string): Promise<{ n: number; phase: Phase; status: AIJobStatus } | null> {
    const [row] = await db.query<{ n: number; phase: Phase; status: AIJobStatus }>("select n, phase, view->>'status' as status from ai_runs where id = $1", [runId]);
    return row ? { ...row, n: Number(row.n) } : null;
  }
  async view(runId: string): Promise<{ n: number; state: RunState } | null> {
    const [row] = await db.query<{ n: number; view: RunState }>("select n, view from ai_runs where id = $1", [runId]);
    return row ? { n: Number(row.n), state: row.view } : null;
  }
}

declare module "fastify" {
  interface FastifyInstance {
    runner: Runner;
  }
}
