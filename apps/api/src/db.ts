import { mkdirSync } from "node:fs";
import path from "node:path";
import { config } from "./config";

export type Query = <T = any>(sql: string, params?: unknown[]) => Promise<T[]>;

export interface Db {
  query: Query;
  /** Runs several queries that all take effect, or none do. Use only the `query` it is given: another would wait for this one forever. */
  tx<T>(run: (query: Query) => Promise<T>): Promise<T>;
  /** Runs several statements without parameters (migrations). */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * Postgres when DATABASE_URL is set; otherwise PGlite, an embedded Postgres
 * stored under DATA_DIR. Both speak the same SQL, so there is one schema.
 */
async function connect(): Promise<Db> {
  if (config.databaseUrl) {
    const pg = (await import("pg")).default;
    pg.types.setTypeParser(20, Number); // int8
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
    return {
      query: async (sql, params) => (await pool.query(sql, params as any[])).rows,
      tx: async (run) => {
        const client = await pool.connect();
        let broken: Error | undefined;
        try {
          await client.query("begin");
          const result = await run(async (sql, params) => (await client.query(sql, params as any[])).rows);
          await client.query("commit");
          return result;
        } catch (err) {
          // A connection that cannot even roll back is not handed to anyone else.
          await client.query("rollback").catch((e: Error) => (broken = e));
          throw err;
        } finally {
          client.release(broken);
        }
      },
      exec: async (sql) => {
        await pool.query(sql);
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = path.join(config.dataDir, "pglite");
  mkdirSync(dir, { recursive: true });
  const lite = new PGlite(dir);
  await lite.waitReady;
  return {
    query: async (sql, params) => (await lite.query(sql, params as any[])).rows as any[],
    tx: (run) => lite.transaction((tx) => run(async (sql, params) => (await tx.query(sql, params as any[])).rows as any[])),
    exec: async (sql) => {
      await lite.exec(sql);
    },
    close: () => lite.close(),
  };
}

const MIGRATIONS: { id: string; sql: string }[] = [
  {
    id: "001_init",
    sql: `
      create table users (
        id text primary key,
        email text not null unique,
        name text not null,
        password_hash text not null,
        is_admin boolean not null default false,
        quota_bytes bigint not null,
        created_at timestamptz not null default now()
      );
      create table sessions (
        id text primary key,
        user_id text not null references users(id) on delete cascade,
        expires_at timestamptz not null
      );
      create table files (
        id text primary key,
        owner_id text not null references users(id) on delete cascade,
        parent_id text references files(id) on delete cascade,
        name text not null,
        kind text not null,
        mime text,
        size bigint not null default 0,
        blob_key text,
        trashed_at timestamptz,
        trashed_root text,
        search_text text not null default '',
        tsv tsvector generated always as (to_tsvector('simple', name || ' ' || search_text)) stored,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      create index files_parent on files(parent_id);
      create index files_owner on files(owner_id);
      create index files_tsv on files using gin(tsv);
      create table ydocs (
        file_id text primary key references files(id) on delete cascade,
        state bytea not null,
        epoch integer not null default 0,
        updated_at timestamptz not null default now()
      );
      create table file_versions (
        id text primary key,
        file_id text not null references files(id) on delete cascade,
        label text,
        size bigint not null default 0,
        blob_key text,
        snapshot bytea,
        created_by text references users(id) on delete set null,
        created_at timestamptz not null default now()
      );
      create index versions_file on file_versions(file_id, created_at desc);
      create table permissions (
        file_id text not null references files(id) on delete cascade,
        user_id text not null references users(id) on delete cascade,
        role text not null,
        primary key (file_id, user_id)
      );
      create index permissions_user on permissions(user_id);
      create table share_links (
        id text primary key,
        file_id text not null references files(id) on delete cascade,
        token text not null unique,
        role text not null,
        password_hash text,
        expires_at timestamptz,
        created_by text references users(id) on delete set null,
        created_at timestamptz not null default now()
      );
      create table comments (
        id text primary key,
        file_id text not null references files(id) on delete cascade,
        parent_id text references comments(id) on delete cascade,
        author_id text references users(id) on delete set null,
        author_name text not null,
        anchor text,
        quote text,
        body text not null,
        resolved boolean not null default false,
        created_at timestamptz not null default now()
      );
      create index comments_file on comments(file_id, created_at);
      create table media (
        id text primary key,
        file_id text not null references files(id) on delete cascade,
        mime text not null,
        size bigint not null,
        blob_key text not null,
        created_at timestamptz not null default now()
      );
      create table uploads (
        id text primary key,
        user_id text not null references users(id) on delete cascade,
        parent_id text,
        name text not null,
        mime text,
        size bigint not null,
        chunks integer not null,
        created_at timestamptz not null default now()
      );
      create table settings (
        key text primary key,
        value jsonb not null
      );
      create table ai_usage (
        id text primary key,
        user_id text not null references users(id) on delete cascade,
        module text not null,
        task text not null,
        provider text not null,
        model text not null,
        input_tokens integer not null,
        output_tokens integer not null,
        created_at timestamptz not null default now()
      );
      create index ai_usage_user on ai_usage(user_id, created_at desc);
    `,
  },
  {
    id: "002_user_theme",
    sql: "alter table users add column theme jsonb",
  },
  {
    id: "004_user_disabled",
    sql: "alter table users add column disabled_at timestamptz",
  },
  {
    id: "005_translations",
    sql: `create table translations (
      file_id text primary key references files(id) on delete cascade,
      source_id text references files(id) on delete set null,
      language text not null,
      source_blocks jsonb,
      synced_at timestamptz
    )`,
  },
  {
    id: "006_stars",
    sql: `create table stars (
      user_id text not null references users(id) on delete cascade,
      file_id text not null references files(id) on delete cascade,
      created_at timestamptz not null default now(),
      primary key (user_id, file_id)
    )`,
  },
  {
    id: "008_user_wallpaper",
    sql: "alter table users add column wallpaper jsonb",
  },
  {
    id: "007_notify_comments",
    sql: "alter table users add column notify_comments boolean not null default true",
  },
  {
    id: "003_password_resets",
    sql: `create table password_resets (
      token_hash text primary key,
      user_id text not null references users(id) on delete cascade,
      expires_at timestamptz not null
    )`,
  },
  {
    id: "009_ai_jobs",
    sql: `create table ai_jobs (
      id text primary key,
      user_id text not null references users(id) on delete cascade,
      module text not null,
      file_id text references files(id) on delete cascade,
      title text not null,
      request text not null,
      status text not null,
      context integer not null default 0,
      live jsonb not null default '{}'::jsonb,
      state jsonb,
      holder text,
      stop_requested boolean not null default false,
      answer text,
      beat_at timestamptz not null default now(),
      queued_at timestamptz not null default now(),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create index ai_jobs_user on ai_jobs(user_id, created_at desc);
    create index ai_jobs_active on ai_jobs(status) where status in ('running', 'queued')`,
  },
  {
    // What a task changed (with the steps that take it back), and whether the person has seen or cleared it.
    // Tasks that had already ended count as seen, so an update does not present them all as new.
    id: "010_ai_job_outcomes",
    sql: `alter table ai_jobs add column outcome jsonb;
    alter table ai_jobs add column seen_at timestamptz;
    alter table ai_jobs add column cleared_at timestamptz;
    update ai_jobs set seen_at = now() where status in ('done', 'failed', 'stopped')`,
  },
  {
    // What the AI model read on the pages of scanned PDFs, by the stored file, which never changes.
    id: "011_scan_pages",
    sql: `create table scan_pages (
      blob_key text not null,
      page integer not null,
      text text not null,
      read_at timestamptz not null default now(),
      primary key (blob_key, page)
    )`,
  },
  {
    // Research kept from Re:Search: a subject, its questions and answers, and what they were answered from. In tables
    // of its own rather than among the files, so nothing that changes a file can ever reach it.
    id: "012_research",
    sql: `create table research (
      id text primary key,
      user_id text not null references users(id) on delete cascade,
      title text not null,
      checks jsonb not null default '[]'::jsonb,
      trashed_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create index research_user on research(user_id, updated_at desc);
    create table research_turns (
      id text primary key,
      research_id text not null references research(id) on delete cascade,
      key text not null,
      n integer not null,
      turn jsonb not null,
      size integer not null,
      created_at timestamptz not null default now(),
      unique (research_id, key)
    );
    create table research_sources (
      id text primary key,
      research_id text not null references research(id) on delete cascade,
      kind text not null,
      title text not null,
      url text,
      file_id text,
      date text,
      pages integer,
      text text not null default '',
      hash text not null,
      blob_key text,
      mime text,
      size bigint not null default 0,
      note text,
      deleted_at timestamptz,
      read_at timestamptz not null default now()
    );
    create index research_sources_of on research_sources(research_id, read_at);
    create table research_made (
      research_id text not null references research(id) on delete cascade,
      file_id text not null references files(id) on delete cascade,
      created_at timestamptz not null default now(),
      primary key (research_id, file_id)
    );
    create index research_made_file on research_made(file_id)`,
  },
  {
    // Research of a file's own, from what its assistant looked up; and whether something from research went into a file.
    id: "013_research_files",
    sql: `alter table research add column file_id text references files(id) on delete set null;
    create index research_file on research(file_id);
    alter table research_made add column written boolean not null default false;
    update research_made set written = true`,
  },
  {
    // What each person changed, or had changed, kept for a month. A file's state at the last look is what the next is compared with.
    // Entries about Drive outlive their item, so "deleted" can be told; the others go with the file.
    id: "014_change_log",
    sql: `create table change_log (
      id text primary key,
      user_id text not null references users(id) on delete cascade,
      file_id text not null,
      drive boolean not null default false,
      by text not null,
      ask text,
      since timestamptz,
      body jsonb not null,
      at timestamptz not null default now()
    );
    create index change_log_of on change_log(user_id, file_id, at);
    create index change_log_drive on change_log(user_id, at) where drive;
    create table change_base (
      user_id text not null references users(id) on delete cascade,
      file_id text not null references files(id) on delete cascade,
      shape text not null,
      since timestamptz not null default now(),
      at timestamptz not null default now(),
      primary key (user_id, file_id)
    );
    create table file_editors (
      file_id text not null references files(id) on delete cascade,
      user_id text not null default '',
      at timestamptz not null default now(),
      primary key (file_id, user_id)
    )`,
  },
  {
    // A quick question is kept for a week, out of every list, so it can still be turned into research with its sources.
    id: "015_quick_questions",
    sql: `alter table research add column quick boolean not null default false;
    create index research_quick on research(updated_at) where quick`,
  },
  {
    // Requests to the assistant that this server works on itself. A row holds all it takes to go on after a restart:
    // the request, the last saved step, what there is to see, and how far approved changes have been made. `holder`
    // and `beat_at` are the lease: a server that has not renewed it lets another one take the run over.
    id: "016_ai_runs",
    sql: `create table ai_runs (
      id text primary key,
      job_id text not null references ai_jobs(id) on delete cascade,
      user_id text not null references users(id) on delete cascade,
      client_key text not null,
      turn_key text not null,
      phase text not null,
      request jsonb not null,
      links jsonb not null default '[]'::jsonb,
      snapshot jsonb,
      extra jsonb,
      view jsonb not null,
      n bigint not null,
      log jsonb,
      words jsonb not null default '[]'::jsonb,
      holder text,
      beat_at timestamptz not null default now(),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (user_id, client_key)
    );
    create index ai_runs_job on ai_runs(job_id, created_at desc);
    create index ai_runs_open on ai_runs(beat_at) where phase <> 'ended'`,
  },
  {
    // A chat is a conversation like research, in a list of its own. And what a person chose about how the assistant
    // talks and listens goes with their account, so that it is the same on their phone.
    id: "017_chats",
    sql: `alter table research add column kind text not null default 'research';
    create index research_chats on research(user_id, updated_at desc) where kind = 'chat';
    alter table users add column prefs jsonb not null default '{}'::jsonb`,
  },
  {
    // A session is a device: what it is, when it was last here, whether it is in front (and which window of it), and when it locks. The lock
    // counts from when the app was left (`away_at`) or last used (`used_at`); `sure_at` is when the person last proved who
    // they are. A device that gets notifications has its address here, encrypted. And of each run: whether its end was
    // looked at, told of, and written about by email.
    id: "018_devices",
    sql: `alter table sessions add column app boolean not null default false, add column device text, add column browser text,
      add column created_at timestamptz not null default now(), add column seen_at timestamptz not null default now(), add column made_from text,
      add column front_at timestamptz, add column front_page text, add column used_at timestamptz not null default now(), add column away_at timestamptz,
      add column lock_after integer, add column locked_at timestamptz, add column sure_at timestamptz;
    create index sessions_user on sessions(user_id);
    create table push_devices (
      id text primary key,
      session_id text not null unique references sessions(id) on delete cascade,
      user_id text not null references users(id) on delete cascade,
      address_hash text not null unique,
      address text not null,
      detail boolean not null default false,
      created_at timestamptz not null default now()
    );
    create index push_devices_user on push_devices(user_id);
    alter table ai_runs add column looked_at timestamptz, add column told_at timestamptz, add column mailed_at timestamptz;
    update ai_runs set told_at = now(), mailed_at = now() where phase = 'ended';
    create index ai_runs_untold on ai_runs(updated_at) where phase = 'ended' and told_at is null;
    create index ai_runs_unmailed on ai_runs(updated_at) where phase = 'ended' and mailed_at is null`,
  },
  {
    // Passkeys: Face ID and the like. Only the public half is here, which is of no use to anyone. Each question to a
    // device is asked once and answered within minutes. A code lets a phone sign in with the consent of a computer.
    id: "019_passkeys",
    sql: `create table passkeys (
      id text primary key,
      user_id text not null references users(id) on delete cascade,
      public_key text not null,
      counter bigint not null default 0,
      transports jsonb not null default '[]'::jsonb,
      name text not null,
      synced boolean not null default false,
      created_at timestamptz not null default now(),
      used_at timestamptz
    );
    create index passkeys_user on passkeys(user_id);
    create table auth_challenges (hash text primary key, purpose text not null, session_id text references sessions(id) on delete cascade, expires_at timestamptz not null);
    create table device_codes (
      id text primary key,
      user_id text not null references users(id) on delete cascade,
      session_id text not null references sessions(id) on delete cascade,
      code_hash text not null unique,
      wait_hash text unique,
      device text, browser text,
      agreed boolean,
      expires_at timestamptz not null
    )`,
  },
  {
    // Why the last notification did not reach the phone's service: "away", or the number it answered with.
    id: "020_push_problem",
    sql: "alter table push_devices add column problem text",
  },
  {
    // The document as it was when a request in a file began. The proposed changes count slides, rows and paragraphs by
    // it, so it is kept until they are made or discarded.
    id: "021_run_files",
    sql: `create table ai_run_files (
      run_id text primary key references ai_runs(id) on delete cascade,
      file_id text not null references files(id) on delete cascade,
      epoch integer not null,
      state bytea not null
    );
    create index ai_run_files_file on ai_run_files(file_id)`,
  },
  {
    // The anonymizer: the words a person hides from the AI service, and the files they looked through for them. A word
    // taken off the list is kept as gone, so that its number is never given to another. Of a file only fingerprints of
    // its text are kept, and what was marked in it and let stand.
    id: "022_anonymizer",
    sql: `create table hidden_words (
      id text primary key,
      user_id text not null references users(id) on delete cascade,
      text text not null,
      kind text not null,
      n integer not null,
      gone boolean not null default false,
      created_at timestamptz not null default now()
    );
    create unique index hidden_words_text on hidden_words(user_id, lower(text));
    create table file_checks (
      user_id text not null references users(id) on delete cascade,
      file_id text not null references files(id) on delete cascade,
      mark text not null,
      seen jsonb not null default '[]'::jsonb,
      kept jsonb not null default '[]'::jsonb,
      at timestamptz not null default now(),
      primary key (user_id, file_id)
    );
    create index file_checks_file on file_checks(file_id)`,
  },
  {
    // What a model on the own network named as private on a page it read, for the person to decide when they look
    // through it. Null where nobody asked for that yet.
    id: "023_scan_names",
    sql: "alter table scan_pages add column found jsonb",
  },
  {
    // Whether the person gave this file to the conversation themselves: attached it, or let the AI open it. Otherwise a
    // model on the own network read it by itself, and its text does not go to one outside. Of those kept before nobody
    // knows, but the assistant of a file reads only what is attached.
    id: "024_source_given",
    sql: `alter table research_sources add column given boolean not null default false;
      update research_sources s set given = true from research r where r.id = s.research_id and r.file_id is not null and s.kind = 'file'`,
  },
  {
    // What the tools of an addon ran, for whom and where. And a chat that belongs to an addon, with what it is about,
    // such as the server that was chosen.
    id: "025_addons",
    sql: `create table addon_log (
      id text primary key,
      user_id text not null references users(id) on delete cascade,
      addon text not null,
      place text,
      tool text not null,
      looks jsonb not null default '[]',
      ok boolean not null,
      ms integer not null,
      research_id text references research(id) on delete set null,
      at timestamptz not null default now()
    );
    create index addon_log_of on addon_log(user_id, addon, place, at desc);
    create index addon_log_at on addon_log(at);
    alter table research add column addon text;
    alter table research add column addon_on text`,
  },
  {
    // Which hidden words stand in a file that was looked through: null for those looked at before this was kept.
    // `lifted` is a word that went off the list with the anonymizer of its file: unlike one that the person took off by
    // itself, it may be found again, and in a conversation that has it already it stays hidden.
    id: "025_hidden_in",
    sql: `alter table file_checks add column words jsonb;
      alter table hidden_words add column lifted boolean not null default false`,
  },
  {
    // How things are done on a person's servers, once it worked there. One that is only offered goes with its chat.
    id: "026_addon_skills",
    sql: `create table addon_skills (
      id text primary key,
      user_id text not null references users(id) on delete cascade,
      addon text not null,
      place text,
      skill jsonb not null,
      updates text,
      research_id text references research(id) on delete cascade,
      kept boolean not null default false,
      active boolean not null default true,
      outside boolean not null default false,
      used integer not null default 0,
      used_at timestamptz,
      failed_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create index addon_skills_of on addon_skills(user_id, addon)`,
  },
  {
    // Servers that are looked at on a schedule. A row that is due belongs to whoever puts their claim on it.
    id: "027_addon_watches",
    sql: `create table addon_watches (
      user_id text not null references users(id) on delete cascade,
      addon text not null,
      place text not null,
      every integer not null,
      state jsonb not null default '{}'::jsonb,
      next_at timestamptz default now(),
      checked_at timestamptz,
      claim text,
      created_at timestamptz not null default now(),
      primary key (user_id, addon, place)
    );
    create index addon_watches_due on addon_watches(next_at)`,
  },
  {
    // The servers a chat is about, when several were ticked. addon_on is null then, so an older GleamSuite works out which one is meant.
    id: "028_addon_some",
    sql: "alter table research add column addon_some jsonb",
  },
  {
    // What commands wrote, for the person to read again. It goes with the entry in the list of what ran, and with the chat.
    id: "029_addon_output",
    sql: `create table addon_output (
      log_id text not null references addon_log(id) on delete cascade,
      n integer not null,
      research_id text references research(id) on delete cascade,
      text text not null,
      cut boolean not null,
      ended jsonb,
      primary key (log_id, n)
    );
    create index addon_output_of on addon_output(research_id)`,
  },
  {
    // Music: playlists, what plays, and what was listened to lately. Songs are the addon's names for them.
    id: "030_music",
    sql: `create table music_playlists (
      id text primary key,
      user_id text not null references users(id) on delete cascade,
      name text not null,
      songs jsonb not null default '[]'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create index music_playlists_of on music_playlists(user_id);
    create table music_now (
      user_id text primary key references users(id) on delete cascade,
      songs jsonb not null,
      before jsonb,
      at integer not null,
      seconds real not null,
      repeat text not null,
      updated_at timestamptz not null default now()
    );
    create table music_recent (
      user_id text not null references users(id) on delete cascade,
      kind text not null,
      ref text not null,
      at timestamptz not null default now(),
      primary key (user_id, kind, ref)
    )`,
  },
  {
    // Of an album that is in the folder more than once, the copy someone chose. Without a row it is the best one.
    id: "031_music_copies",
    sql: `create table music_copies (
      user_id text not null references users(id) on delete cascade,
      album text not null,
      copy text not null,
      at timestamptz not null default now(),
      primary key (user_id, album)
    )`,
  },
  {
    // What was looked up about an album, by what its files say (`mark`). `fixes` and `picture` are shown in place of the
    // files' own, `wants` and `want_picture` wait for a yes. The files themselves are never changed.
    id: "032_music_tags",
    sql: `create table music_tags (
      id text primary key,
      mark text not null unique,
      album text not null,
      song text not null,
      state text not null,
      title text not null,
      artist text,
      cover text,
      found jsonb,
      wants jsonb not null default '[]'::jsonb,
      want_picture text,
      parts jsonb not null default '[]'::jsonb,
      fixes jsonb not null default '[]'::jsonb,
      picture text,
      over boolean not null default false,
      did jsonb not null default '[]'::jsonb,
      at timestamptz not null default now()
    );
    create index music_tags_state on music_tags(state, at desc)`,
  },
  {
    // The words of songs as LRCLIB had them, by what it was asked. Null: it had none.
    id: "033_music_lyrics",
    sql: `create table music_lyrics (
      id text primary key,
      words jsonb,
      at timestamptz not null default now()
    );
    create index music_lyrics_at on music_lyrics(at desc)`,
  },
];

export let db: Db;

export async function initDb(): Promise<void> {
  db = await connect();
  await db.exec("create table if not exists migrations (id text primary key, applied_at timestamptz not null default now())");
  const applied = new Set((await db.query<{ id: string }>("select id from migrations")).map((r) => r.id));
  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue;
    await db.exec(`begin; ${m.sql}; insert into migrations (id) values ('${m.id}'); commit;`);
  }
}

export async function getSetting<T>(key: string): Promise<T | null> {
  const rows = await db.query<{ value: T }>("select value from settings where key = $1", [key]);
  return rows[0]?.value ?? null;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await db.query(
    "insert into settings (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = excluded.value",
    [key, JSON.stringify(value)],
  );
}

export async function deleteSetting(key: string): Promise<void> {
  await db.query("delete from settings where key = $1", [key]);
}
