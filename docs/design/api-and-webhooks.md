# GleamSuite API and Webhooks

**Status: design, not built yet.** This describes what the API and webhooks will do, so they can be built later and so other people can see what is coming. Details may change while it is built.

## In one minute

GleamSuite will have a plain HTTP API so that other services, such as n8n, Paperless-ngx, Node-RED, Home Assistant or your own scripts, can **create, read, update and delete** Docs, Sheets, Slides and ordinary files such as `.md`.

- **The API** is how other services ask GleamSuite to do something: "make a Doc", "give me this Sheet as CSV", "add these rows".
- **Webhooks** are how GleamSuite tells other services that something happened: "a file was added to /Inbox".
- **Every call is visible.** Each file has an Activity tab that shows which token read or changed it and when. Every change through the API also saves a version you can restore.

The API has three rules:

1. **Boring:** JSON, standard HTTP methods and status codes, and formats people already use (Markdown, CSV, DOCX, XLSX, PPTX).
2. **Secure by default:** off until an admin turns it on. A token can never do more than the person who made it, and it can be limited to read-only and to one folder.
3. **Easy to reach:** works over plain HTTP on a LAN, inside Docker and over Tailscale. Anything that can send an HTTP request can use it.

## Contents

- [Quick start](#quick-start)
- [Tokens](#tokens)
- [Files and formats](#files-and-formats)
- [Endpoints](#endpoints)
- [Updating safely](#updating-safely)
- [Errors and limits](#errors-and-limits)
- [Webhooks](#webhooks)
- [Seeing what the API did](#seeing-what-the-api-did)
- [Networks: LAN, Docker and Tailscale](#networks-lan-docker-and-tailscale)
- [Security summary](#security-summary)
- [Build order](#build-order)
- [Open questions](#open-questions)

---

## Quick start

1. An admin turns the API on: **Settings > API > Allow API access**.
2. You make a token: **Settings > API tokens > New token**. Give it a name ("n8n Paperless sync"), choose what it may do, and copy it. It is shown once.
3. Call the API with the token in the `Authorization` header:

```bash
TOKEN=gs_live_...
BASE=http://gleamsuite.local:4000/api/v1

# List what is in a folder
curl -H "Authorization: Bearer $TOKEN" "$BASE/files?folder=fld_123"

# Make a Doc from Markdown
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Meeting notes","type":"doc","folder":"fld_123","content":"# Notes\n\n- First point","format":"md"}' \
  "$BASE/files"

# Read a Sheet as CSV
curl -H "Authorization: Bearer $TOKEN" "$BASE/files/fil_456/content?format=csv"

# Add rows to a Sheet
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"rows":[["2026-12-21","Invoice 1042","149.00"]]}' \
  "$BASE/sheets/fil_456/rows"

# Move a file to the trash
curl -X DELETE -H "Authorization: Bearer $TOKEN" "$BASE/files/fil_456"
```

The full description of every endpoint is at `/api/v1/openapi.json` (OpenAPI 3.1). Tools such as n8n, Postman and code generators can read it.

---

## Tokens

A token is a long random string that starts with `gs_`. It **acts as the person who made it**: it passes through the same permission checks as the web app, so it can only see and change what that person can.

### What you choose when you make a token

| Setting | Choices | Default |
| --- | --- | --- |
| Name | Free text, shown in Activity and version history | Required |
| Access | **Read only** or **Read and write** | Read only |
| Folder | The whole Drive, or one folder and what is under it | One folder (you pick) |
| Expires | 30 days, 90 days, 1 year, never | 90 days |

Limiting a token to one folder is the strongest protection there is. If a token leaks, only that folder is at risk. "Paperless can only touch /Inbox" is a good habit.

### Rules

- Send it only in the header: `Authorization: Bearer gs_...`. **Never put it in a URL**, because URLs end up in logs.
- GleamSuite stores only a hash of the token, the same way it stores sign-in sessions. If you lose it, make a new one.
- The tokens page shows each token's name, access, folder, when it was created, when it was **last used and from which address**, and a **Revoke** button.
- Admins can see every token in the workspace (names and owners, never the secret) and revoke any of them. Removing a person revokes their tokens.
- Turning the API off in Settings stops every token at once, without deleting them.

### Scopes in detail

| Access | Allows |
| --- | --- |
| Read only | List, read metadata, read content, download |
| Read and write | All of the above, plus create, update, rename, move, trash |

There is no scope for permanent deletion or for sharing. Those stay in the web app (see [Open questions](#open-questions)).

---

## Files and formats

Everything in Drive is a **file** with an `id`. Its `type` says what it is:

| `type` | What it is |
| --- | --- |
| `folder` | A folder |
| `doc` | A GleamSuite Doc |
| `sheet` | A GleamSuite Sheet |
| `slides` | A GleamSuite presentation |
| `file` | Any uploaded file: `.md`, `.pdf`, images, audio, and so on |

### Formats you can read and write

| Type | Read as (`?format=`) | Create or replace from |
| --- | --- | --- |
| `doc` | `md` (default), `html`, `txt`, `docx`, `pdf`* | `md`, `html`, `txt`, `docx` |
| `sheet` | `csv` (default, first tab), `json`, `xlsx` | `csv`, `json`, `xlsx` |
| `slides` | `md` (default, outline), `json`, `pptx`, `pdf`* | `md` (one slide per `#` heading), `pptx` |
| `file` | The file itself, unchanged | Any bytes (upload) |

\* PDF needs the optional converter, as it does in the web app today.

**Sheets in detail**

- `?tab=Name` chooses a tab, and `?range=A1:D50` a range.
- `?values=computed` (default) gives what the cells show. `?values=formulas` gives the formulas.
- JSON looks like this, with the first row used as keys if you add `?header=1`:

```json
{ "tab": "Invoices", "range": "A1:C3", "rows": [["Date", "Number", "Amount"], ["2026-12-21", "1042", 149]] }
```

**Markdown files** (`.md`) are ordinary files. Reading gives the text, and replacing writes new text. If you want to edit it in GleamSuite as a Doc, use `POST /files/{id}/convert` (see below).

### What a file looks like

```json
{
  "id": "fil_456",
  "type": "sheet",
  "name": "Invoices 2026",
  "folder": "fld_123",
  "mime": null,
  "size": 18432,
  "version": "v_9f2c",
  "created_at": "2026-11-02T09:14:00Z",
  "updated_at": "2026-12-21T10:03:11Z",
  "owner": { "id": "usr_1", "name": "Alex" },
  "url": "http://gleamsuite.local:3000/sheets/fil_456"
}
```

`version` changes every time the content changes. Use it to avoid overwriting someone else's edit (see [Updating safely](#updating-safely)).

---

## Endpoints

All paths start with `/api/v1`. Every request needs a token. Bodies are JSON unless they are an upload.

### Files

| Method and path | What it does | Access |
| --- | --- | --- |
| `GET /files?folder={id}` | List a folder. Without `folder`: the token's folder, or the top of your Drive | Read |
| `GET /files/search?q=...` | Search names and contents, as in Drive | Read |
| `GET /files/{id}` | One file's details | Read |
| `GET /files/{id}/content?format=...` | Read the content | Read |
| `POST /files` | Create a folder, Doc, Sheet or Slides, or upload a file | Write |
| `PUT /files/{id}/content` | Replace the content | Write |
| `PATCH /files/{id}` | Rename or move: `{"name": "...", "folder": "..."}` | Write |
| `DELETE /files/{id}` | Move to the trash. It can be restored from the web app | Write |
| `POST /files/{id}/restore` | Take it out of the trash | Write |
| `POST /files/{id}/convert` | Turn a `.md`, `.docx`, `.csv`, `.xlsx` or `.pptx` file into a Doc, Sheet or Slides | Write |
| `GET /files/{id}/versions` | List versions | Read |
| `GET /files/{id}/activity` | Who touched this file, and when (see [below](#seeing-what-the-api-did)) | Read |

### Creating

A Doc, Sheet or Slides from content:

```json
POST /files
{ "type": "doc", "name": "Meeting notes", "folder": "fld_123", "format": "md", "content": "# Notes" }
```

An empty one: leave out `content` and `format`.

A folder:

```json
POST /files
{ "type": "folder", "name": "Invoices", "folder": "fld_123" }
```

An upload of any file, such as a `.md` or a PDF, as `multipart/form-data`:

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" \
  -F "folder=fld_123" -F "file=@notes.md" "$BASE/files"
```

Large uploads use the same chunked upload the web app already uses. The details will be in the OpenAPI file.

If a file with the same name already exists in the folder, the new one gets a number added, as in the web app. Add `"if_exists": "error"` to get a `409` instead, or `"if_exists": "replace"` to replace the content of the existing file.

### Sheets

| Method and path | What it does | Access |
| --- | --- | --- |
| `GET /sheets/{id}/tabs` | List tabs | Read |
| `GET /sheets/{id}/values?tab=...&range=...` | Read a range as JSON | Read |
| `PUT /sheets/{id}/values` | Write a range: `{"tab": "...", "range": "B2", "rows": [[...]]}` | Write |
| `POST /sheets/{id}/rows` | Add rows after the last filled row: `{"tab": "...", "rows": [[...]]}` | Write |

Adding rows is the most common thing automations do, so it gets its own endpoint. It never overwrites anything, and it is safe to call while people are editing.

### Docs

| Method and path | What it does | Access |
| --- | --- | --- |
| `POST /docs/{id}/append` | Add content at the end: `{"format": "md", "content": "..."}` | Write |

Adding to the end, for a log or meeting notes, is also safe while people are editing.

### Workspace

| Method and path | What it does |
| --- | --- |
| `GET /me` | Who the token belongs to, its access and folder. Useful to test a token |
| `GET /openapi.json` | This API, described for tools. Needs no token |

---

## Updating safely

People may have a document open while an automation changes it. GleamSuite documents are edited live by several people at once, so the API does not simply overwrite the stored file.

**Every change through the API:**

1. **Saves a version first**, labelled with the token's name, so you can always go back. For example: *"Before change by n8n Paperless sync"*.
2. **Is applied on the server as one edit**, exactly as if another person had made it. Anyone with the document open sees it appear, and their own unsaved typing is kept.
3. **Can be checked against the version you read.** Send the `version` you got as `If-Match`. If someone changed the document since then, you get `409 Conflict` and nothing is changed. Read it again and retry. This is optional: simple clients can leave it out.

```bash
curl -X PUT -H "Authorization: Bearer $TOKEN" -H "If-Match: v_9f2c" \
  -H "Content-Type: text/markdown" --data-binary @notes.md \
  "$BASE/files/fil_789/content?format=md"
```

**Retries.** On any `POST`, you may send an `Idempotency-Key` header with a value of your choice, for example the n8n execution id. If the same key arrives again within 24 hours, GleamSuite returns the first answer instead of doing it twice. This stops duplicate Docs or duplicate rows when a network call is retried.

**Versions and storage.** API changes that come quickly one after another on the same file, from the same token, are grouped into one version per 10 minutes, so a busy automation does not fill version history or storage.

---

## Errors and limits

Every error has the same shape:

```json
{ "error": { "code": "not_found", "message": "No file with this id, or this token cannot see it." } }
```

| Status | `code` | Meaning |
| --- | --- | --- |
| 400 | `bad_request` | Something in the request is wrong. The message says what |
| 401 | `unauthorized` | No token, an unknown token, or an expired or revoked one |
| 403 | `forbidden` | The token is read-only, outside its folder, or the API is switched off |
| 404 | `not_found` | No such file, or the token is not allowed to know it exists |
| 409 | `conflict` | The file changed since your `If-Match` version, or the name exists with `if_exists: error` |
| 413 | `too_large` | Over the upload limit or the owner's storage quota |
| 422 | `unsupported_format` | That format cannot be read or written for this type |
| 429 | `rate_limited` | Too many requests. Wait for `Retry-After` seconds |
| 500 | `server_error` | Something broke in GleamSuite. Please report it |

**Lists** return up to 100 items with a `next` cursor. Pass it as `?cursor=...` to get the next page.

**Rate limit:** 120 requests a minute per token by default, set by an admin. Responses include `RateLimit-Remaining` and `RateLimit-Reset` headers.

---

## Webhooks

A webhook is an address, such as an n8n Webhook node URL, that GleamSuite calls when something happens. The service on the other end then uses the API if it needs more.

### Setting one up

**Settings > Webhooks > New webhook**:

| Setting | Notes |
| --- | --- |
| URL | Where to send events, for example `http://n8n:5678/webhook/abc`. LAN, Docker and Tailscale addresses are allowed |
| Events | Which events to send (below) |
| Folder | Only events for files in this folder and under it. Defaults to one folder |
| Secret | Generated for you and shown once. Used to sign each delivery |

A webhook belongs to a person and only sends events for files that person can see. Admins can see and turn off every webhook.

### Events

| Event | When |
| --- | --- |
| `file.created` | A file or folder is created or uploaded |
| `file.updated` | The content changes. Sent at most once a minute per file while people are typing |
| `file.renamed` | The name changes |
| `file.moved` | It moves to another folder |
| `file.trashed` | It goes to the trash |
| `file.restored` | It comes back from the trash |
| `sheet.rows_added` | Rows are added through the API or the web app |
| `comment.created` | Someone comments on the file |
| `webhook.test` | You press **Send test** in Settings |

### What GleamSuite sends

A `POST` with a JSON body:

```json
{
  "id": "evt_01JF...",
  "event": "file.created",
  "created_at": "2026-12-21T10:03:11Z",
  "file": {
    "id": "fil_456",
    "type": "doc",
    "name": "Meeting notes",
    "folder": "fld_123",
    "version": "v_9f2c",
    "url": "http://gleamsuite.local:3000/docs/fil_456"
  },
  "by": { "type": "user", "id": "usr_1", "name": "Alex" }
}
```

- `by.type` is `user` for a person, or `token` for an API token (with the token's name), so automations can ignore their own changes and avoid loops.
- **The content is not included.** The receiver fetches it with the API if it needs it. This keeps payloads small and means a webhook URL alone never exposes a document.

### Headers

| Header | Value |
| --- | --- |
| `GleamSuite-Event` | The event name, for example `file.created` |
| `GleamSuite-Delivery` | The event `id`. Use it to ignore a repeat |
| `GleamSuite-Signature` | `t=1766311391,v1=<hex>` (see below) |

### Checking the signature

On a LAN without HTTPS, the signature is what proves a request came from your GleamSuite and was not changed on the way.

`v1` is an HMAC-SHA256, using your webhook secret, of the timestamp `t`, a full stop, and the raw body: `HMAC_SHA256(secret, t + "." + body)`. Reject the request if the signature does not match, or if `t` is more than 5 minutes old.

```js
// Node.js, or an n8n Code node
const crypto = require("crypto");

function verify(secret, header, rawBody) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  const expected = crypto.createHmac("sha256", secret).update(`${parts.t}.${rawBody}`).digest("hex");
  const fresh = Math.abs(Date.now() / 1000 - Number(parts.t)) < 300;
  return fresh && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}
```

```python
# Python
import hmac, hashlib, time

def verify(secret: str, header: str, raw_body: bytes) -> bool:
    parts = dict(p.split("=", 1) for p in header.split(","))
    expected = hmac.new(secret.encode(), f"{parts['t']}.".encode() + raw_body, hashlib.sha256).hexdigest()
    fresh = abs(time.time() - int(parts["t"])) < 300
    return fresh and hmac.compare_digest(expected, parts["v1"])
```

### Delivery and retries

- Your service should answer with any `2xx` within 10 seconds. Do slow work after answering.
- If it does not, GleamSuite retries after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours, then gives up.
- After 3 days of failures in a row, the webhook is paused and its owner is told. **Resume** in Settings turns it back on.
- Events can arrive more than once or out of order. Use `GleamSuite-Delivery` to skip repeats, and fetch the file if the order matters.
- **Settings > Webhooks > (a webhook) > Deliveries** shows the last 100 attempts: event, time, status code and how long it took, with **Resend**.

---

## Seeing what the API did

You should always be able to answer "what did that automation touch?". Two places show it.

### 1. Version history: every change

Every change made through the API saves a version (see [Updating safely](#updating-safely)), named after the token:

> **Changed by n8n Paperless sync** (token of Alex) · 21 Dec, 10:03 · Restore

Changes are what version history is for, so they belong there. A version holds the document as it was, so you can compare it and restore it.

### 2. Activity: every access, reads included

Reading a file does not change it, so a read does not create a version. Reads would fill version history with identical copies, push out real versions (automatic versions are capped), and use up storage. Instead, each file gets an **Activity** tab next to Versions:

| When | Who | What |
| --- | --- | --- |
| 21 Dec, 10:03 | n8n Paperless sync (token of Alex) | Read as CSV |
| 21 Dec, 10:03 | n8n Paperless sync (token of Alex) | Added 3 rows |
| 21 Dec, 10:01 | Webhook "Paperless inbox" | Sent `file.updated` → 200 OK |
| 21 Dec, 09:40 | Sam | Edited |

What is recorded:

- **Every API call on a file**: reads, downloads, creates, changes, renames, moves, trash and restore. It records which token, whose it is, what it did, the format, the result, and the address it came from.
- **Every webhook delivery** about the file: which webhook, which event, and the response.
- **Folder listings and searches** are recorded once on the folder ("Listed this folder"), not once for every file in it, so the log stays readable.
- **Repeats are grouped.** The same token reading the same file again within an hour adds to a count ("Read as CSV ×12") instead of adding a row.

There are three ways to look at it:

- **On a file:** the Activity tab, for anyone who can edit the file.
- **On a token:** **Settings > API tokens > (a token) > Activity** lists every file it touched, newest first, with a filter for reads or changes. This answers "what has this token done?" in one place.
- **For admins:** **Settings > API > Activity** for the whole workspace, with an export to CSV.

Activity is kept for 90 days by default (an admin setting). Versions follow the usual version rules.

### Is this realistic?

Yes. It costs one database row per call, or per group of repeated calls, written after the response is sent so the API does not slow down. One small table (`api_activity`: time, file, token, user, action, detail, result, address, count) plus an index on file and on token covers all three views. Grouping repeated reads and recording folder listings once keeps it small, even with an automation polling every minute.

---

## Networks: LAN, Docker and Tailscale

Most people run GleamSuite on their own network in a container, often without HTTPS. The API is designed for that.

| How services reach GleamSuite | Encrypted? | What to use |
| --- | --- | --- |
| **Same Docker host** (n8n, Paperless and GleamSuite side by side) | Traffic never leaves the machine | The service name: `http://api:4000/api/v1` |
| **Tailscale** | Yes, Tailscale encrypts everything | `http://<machine>:4000/api/v1`, or `tailscale serve` for a real HTTPS address |
| **Plain LAN** | No | Fine on a home network. On a shared network, use Tailscale or a reverse proxy with HTTPS |
| **Reverse proxy** (Caddy, Nginx Proxy Manager, Traefik) | Yes | `https://gleamsuite.example.lan/api/v1` |

What follows from that:

- **HTTPS is not required.** Tokens work over plain HTTP. The risk on an unencrypted network is that someone on the same network could read a token, so the defaults keep that small: read-only, one folder, an expiry, and "last used from" on the tokens page so a stranger's address stands out.
- **The tokens page shows a quiet note** when it is opened over plain HTTP from another machine: *"This connection is not encrypted. On a shared network, use Tailscale or HTTPS."* It does not block anything.
- **Webhooks may call LAN, Docker and Tailscale addresses**, because that is where n8n usually is. Everything else that fetches web addresses for you, such as the AI assistant reading a web page, keeps blocking private addresses as it does today.
- **Links in responses** (`url`) use the configured public address (`PUBLIC_WEB_URL`, which already exists), not a guess from the request. People reach the same server by IP, hostname, container name and tailnet name.
- Behind a reverse proxy, set `TRUST_PROXY=1` so GleamSuite believes `X-Forwarded-Proto` and the client address. It is off by default.
- **Do not use Tailscale Funnel** for GleamSuite. Funnel puts it on the public internet.

### Example: n8n next to GleamSuite in Docker Compose

```yaml
services:
  n8n:
    image: n8nio/n8n
    networks: [gleamsuite]
    # In n8n, call http://api:4000/api/v1 with header Authorization: Bearer gs_...

networks:
  gleamsuite:
    external: true
    name: gleamsuite_default   # GleamSuite's network: <folder name>_default
```

---

## Security summary

- The API is **off** until an admin turns it on.
- Tokens **act as their owner** and go through the same permission checks as the web app. They can never see or do more.
- New tokens default to **read-only, one folder, 90 days**.
- Only a **hash** of each token is stored. The secret is shown once.
- The token goes **only in the `Authorization` header**, never in a URL.
- **Delete means trash.** There is no permanent delete, no sharing and no permission changes through the API.
- Every change saves a **version** first, and every access is in **Activity**.
- **Rate limits** per token.
- Webhooks are **signed**, limited to one folder by default, carry **no document content**, and are paused after repeated failures.
- Webhooks are the **only** feature allowed to call private network addresses.
- Admins can see and revoke **every** token and webhook, and switch the whole API off at once.

---

## Build order

Each step is useful on its own.

1. **Tokens:** table, hashing, the Settings page, admin switch, scopes, folder limit, "last used".
2. **Activity:** the `api_activity` table and the file, token and admin views. Built early so every endpoint records from day one.
3. **Files:** list, details, create, upload, rename, move, trash, restore, and read content in each format.
4. **Writes to documents:** replace content (with a version first, applied live, `If-Match`), Sheets rows and values, Doc append, `Idempotency-Key`.
5. **OpenAPI file** and a page of curl examples.
6. **Webhooks:** Settings page, events, signing, retries, the delivery log.
7. **Later:** an n8n community node and an MCP server, both built on this same API.

---

## Open questions

- **Permanent delete and emptying the trash.** Left out on purpose. Is there a real need?
- **Sharing through the API**, such as making a share link. Useful for "send this report", but it lets data out. Maybe a separate scope that is off by default.
- **Tokens without a person** (a "service account" owned by the workspace), so automations keep working when someone leaves. Possible later. For now, tokens belong to people.
- **WebDAV**, so apps that only write to a folder (MeTube, scanners, phone backups) can put files straight into Drive without a script in between.
- **Comments** (read, add, resolve) through the API.
