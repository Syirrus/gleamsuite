# Background AI tasks

**Status: built in 0.3.** This describes how the assistant keeps working while you do something else, and how the server shares the model between everyone.

## In one minute

Ask the assistant for something long, such as "make slides from this 10 page report", and go on with your day: open another file, upload, read. The work carries on in the background.

- **Tasks** in the sidebar, under Trash, lists everything the assistant is doing for you. A pulsing dot means it is working. Tap a task to see what it is thinking about, how fast it writes (tok/s) and how much of the model's context it uses.
- **Your context bucket** sits at the top of the list: how much of the model your running tasks take, out of what the admin gave you.
- **When the assistant needs you**, because it asked a question or has changes for you to review, the task turns amber, the Tasks count shows it, a message pops up with a button to answer, and the tab title says `(1)`. If you allowed notifications, your computer or phone tells you too.
- **On a phone**, a small pill above the bottom bar shows that tasks are running; tap it to see the list.
- **Closed the tab?** The task is paused, not lost. Press **Resume** on any device and it carries on from the last step it finished.
- **Or let the server do it.** With *Let the server do the work in Drive and Re:Search* on (Settings › AI, off by default), those requests do not stop when you close the page, and need no Resume. You can follow and answer them on any device. See [The assistant on the server](mobile-app.md#the-assistant-on-the-server). Documents, spreadsheets and presentations still work as described here.

## How it works

The assistant's work is a loop: ask the model for one step, carry out what it asked for (read part of the file, propose an edit), and ask again. That loop runs in your browser, because the edits are made to the live document the same way your own typing is.

Until now the loop lived inside the assistant panel of the open file, so leaving the file stopped it. Now:

1. **The panel lives at the top of the app.** Each file's assistant is drawn into the file's side panel while the file is open, and is kept, out of sight, when you leave. Its conversation, timeline and proposed changes stay as they were.
2. **When you leave a file mid-task, the task moves to a background copy of the file.** The app opens its own connection to the document, the same way a second tab would, and the assistant carries on there between one step and the next. Its changes reach the document, and anyone who has it open, as they are made.
3. **Work handed over from Drive or My Search starts in the background.** You stay where you are; the new task appears in the list. **Open** takes you to the file when you want to watch.
4. **After every step the task is saved on the server**: the conversation so far, its proposed changes and what it is doing. That is what Resume picks up, and what another device shows.

### Applying changes

- **Auto-apply on:** the task applies its changes when it finishes, in the background, as it does in the panel.
- **Auto-apply off:** the task ends as **Ready to review · 14 changes**. Open it to review and apply, as before.
- Changes worked out from a web search, and changes a file type always reviews (such as moving files to the trash in Drive), still wait for review, as they always have.
- When that happens with Auto-apply on, the task's details in the list say why it waits: *based on a web search*, or *new files and changes in Drive are always checked by a person*.

## The context pool

A model holds only so much text at once, its *context*. A local model, such as one in LM Studio, also shares that room between the requests it runs at the same time. Too many large tasks at once and every one of them slows down or fails.

An admin sets two numbers in **Settings › AI › Background tasks**:

| Setting | Meaning | Default |
| --- | --- | --- |
| Server pool | Context, in tokens, that all running tasks together may take | The model's context size |
| Per-person bucket | Context one person's running tasks may take | The same as the pool |

What a running task takes is the size of its conversation as of its last step, as the model counted it. Before its first step, the app's own estimate is used.

A new task starts when it fits in both the pool and your bucket. Otherwise it waits, shown as **Waiting for room**, and starts by itself when room frees up, oldest first. Some rules keep this from getting stuck:

- A task that fits **never waits behind a larger one** that does not.
- **Someone with nothing running is never blocked by their own bucket**, and when nothing is running anywhere the oldest waiting task always starts, however large.
- **A running task is never stopped** because it grew: the limits only decide when new tasks start.
- Tasks waiting for an answer or a review take no room.

Everyone sees their own bucket. Admins also see the whole pool.

## Seeing a task from another device

The list also shows tasks running in another tab or on another device, from what they saved last. From there you can:

- **Stop** a task. The tab running it stops within a few seconds.
- **Answer** a question. Your answer is passed to the tab running the task.
- **Resume** a paused task, or **Take over** one still running elsewhere. It moves to the device you are on and carries on from the last saved step. The other tab lets go of it.
- **Review** or **Open** a task waiting on a question or on changes. It moves to the device you are on first, so the file opens on the question or the changes. A task that was reloaded away in this same tab counts as paused straight away.

A task is *paused* when the tab running it has not been heard from for a couple of minutes and is not in the middle of a model step.

## What the list shows

| Look | Meaning |
| --- | --- |
| Pulsing accent dot | Working |
| Hollow dot | Waiting for room in the pool |
| Amber dot | Needs you: a question, or changes to review |
| Green tick | Done |
| Red mark | Failed |
| Amber outline | Paused: press Resume |

Expanded, a task shows:

- what it is doing now,
- its speed in tokens per second,
- its context bar (used / the model's context),
- the latest line of its reasoning,
- the question, with its suggested answers, when it asked one,
- **Open**, **Stop**, **Resume** and **Dismiss**.

Finished tasks stay for a day, or until dismissed.

## API

All routes need a signed-in user. They are internal to the web app, not part of the public API.

| Method and path | Does |
| --- | --- |
| `GET /api/ai/jobs` | Your tasks, newest first, with your bucket (and the pool, for admins) |
| `POST /api/ai/jobs` | Starts a task, or continues the one that asked a question. Answers whether it may run now |
| `POST /api/ai/jobs/:id/admit` | A waiting task asks again whether it may start |
| `PATCH /api/ai/jobs/:id` | The tab running a task reports progress and saves its state. Also the heartbeat. The reply says whether to stop, an answer typed elsewhere, or that another device took the task over |
| `POST /api/ai/jobs/:id/claim` | Resume or take over a task on this device. Returns its saved state |
| `POST /api/ai/jobs/:id/stop` | Asks the tab running a task to stop it |
| `POST /api/ai/jobs/:id/answer` | Passes an answer to the tab running a task |
| `DELETE /api/ai/jobs/:id` | Dismisses a finished task |
| `GET /api/settings/ai/jobs` / `PUT` | Admin: the pool and bucket sizes |

`POST /api/ai/agent` takes an optional `jobId`, so the server knows a task is in the middle of a step and records its context size when the step ends.

## Limits of this version

- **The work runs in a browser tab.** Closing every tab, or a phone putting the browser to sleep, pauses a task until it is resumed. Running the loop on the server instead is the natural next step. The task list, saved state and pool would stay as they are.
- **Ctrl+Z does not take back changes made in the background**, because they were not typed in your editor. Version history has them.
- **The Drive assistant itself is not resumed.** A paused Drive task offers **Ask again**, with the request filled in. The work it hands to files, which is usually the long part, does resume.
- If a file was changed by someone else between a task's last step and its Resume, a Docs task cannot apply its proposals and says so, as the panel already does.
