# GleamSuite on your phone

**Status: stages 0 to 6 are built, and most of 7. The assistant on the server and the app with its chats came with version 0.9.2, both off by default; notifications, Face ID and voice with 0.9.4 and 0.9.5, all three used on a real iPhone. The assistants of files on the server came with 0.9.6, and files on the phone with 0.9.7, tested in Chromium. An Android phone is still to be tried.** Drawn up on 2026-12-25, at version 0.9.1. It describes a phone app for GleamSuite that you install from your own server, and the order to build it in. A clickable design of the main screens was tried and approved first; [What it looks like](#what-it-looks-like) records what was agreed.

## In one minute

You add GleamSuite to your phone's home screen. It opens like an app, unlocks with Face ID, and shows an empty chat. You ask for something, by typing or talking, and put the phone away. The work goes on **on your server**. When it is done, the phone says "Your answer is ready".

- **The assistant does the heavy lifting.** It answers, researches, tidies Drive and changes documents, sheets and slides. You approve what matters.
- **It is private.** The app talks to your own server and to no messenger. Notifications do not say what a chat is about, unless you choose that yourself.
- **The web version stays as it is.** Both show the same chats, topics and files.

Two things matter most, in this order: **privacy and security**, then **polish**. Where they conflict with a feature, the feature waits.

## Contents

- [Decisions already made](#decisions-already-made)
- [What it looks like](#what-it-looks-like)
- [The assistant on the server](#the-assistant-on-the-server)
- [Chats, Re:Search and Drive](#chats-research-and-drive)
- [Files on the phone](#files-on-the-phone)
- [Notifications](#notifications)
- [Face ID and signing in](#face-id-and-signing-in)
- [Ramble](#ramble)
- [Installing it](#installing-it)
- [Security summary](#security-summary)
- [New tables and endpoints](#new-tables-and-endpoints)
- [Build order](#build-order)
- [Risks](#risks)
- [Not in this version](#not-in-this-version)
- [Open questions](#open-questions)

## Decisions already made

| Question | Decision | Why |
| --- | --- | --- |
| Telegram, Signal or our own app? | Our own, as an installable web app (PWA) | With a bot, the messenger or its client sees the chat. Our own app keeps it between your phone and your server |
| Where does the assistant run? | On the server | People switch apps all the time, and a phone suspends a web app within seconds. A web worker or service worker cannot prevent that |
| What opens first? | A new, empty chat | As in the Claude and ChatGPT apps |
| How long are chats kept? | Until you delete them, like Re:Search topics | |
| How much of Docs, Sheets and Slides? | Reading, small edits, and asking the assistant for the rest | |
| Notifications? | Push, working out of the box, with generic wording. A switch shows what it is about instead. Email only as a sparing fallback | No Apple or Google developer account is needed |
| Voice? | Yes, with Ramble | |
| Vibration? | Not now | Not available to web apps on iPhone |
| Look? | Your Appearance settings: colours, font, text size and text effect, but roomier than the web on a phone | |
| Public API? | Not needed for this. The app uses internal endpoints | [Its own plan](api-and-webhooks.md) stands |

## What it looks like

### Screens

| Screen | What is on it |
| --- | --- |
| **Lock** | The mark, and Unlock. Password below it |
| **New chat** | The mark, a short greeting, a few suggestions, and the box to type in: **+**, the text, the microphone |
| **Chat** | Your question in a bubble, the answer as plain text on the page. One quiet line for what it is doing ("Reading Kitchen quotes"); tap it for the steps |
| **Side menu** | Search, New chat, Re:Search, Drive, then your chats by day. Your name and Settings at the bottom |
| **+ sheet** | Camera, Photos, Files; switches for web search and Research |
| **Voice** | A live level, the words as they are heard, then the tidied request to send or change |
| **Re:Search** | Your topics, and a box: "What do you want to find out?" |
| **Drive** | Folders and files, and a box: "Ask about your files" |
| **File** | The file, easy to read, and a box: "Ask for a change" |
| **Settings** | Appearance, Notifications, Face ID, Add to phone, Sign out |

### Rules for every screen

- **The assistant does the work, so the screens stay simple.** This rule settles design questions. Before a button, menu or setting is added, ask: can you just ask for it? If so, it is not added. By hand you read, approve, undo, and fix a word or a number.
- **One thing at a time.** One main button on a screen. No toolbars in a chat.
- **Roomy.** Text at 17px at normal size, 22px at the sides, anything you tap at least 44px high.
- **Changes are cards.** A proposed change shows what will happen, with **Discard** and one clear button that names the action, such as "Move them". Afterwards there is an Undo.
- **Every screen has its empty, loading, offline and failed state** designed, not left over.
- It respects the phone's safe areas, keyboard, back gesture, screen reader and "less motion" setting.

### Scrolling

The feed glides instead of jumping:

1. A new question moves to the top, and the answer fills the space below it.
2. When that space is full, the page follows the last line in one steady movement.
3. Scroll up and it lets go. An arrow appears; tapping it, or scrolling back to the end, picks it up again.
4. Text that is still arriving never moves what you are reading.

**Built** in `apps/web/src/lib/glide.ts`. The app does all four. The assistant on the web moves the same way, with one difference: it stays with the last line from the start, because there the question does not move to the top.

### Movement

Everything that slides moves by one spring, `spring()` and `way()` in `packages/core/src/phone.ts`, played by `apps/web/src/lib/motion.ts`:

- It depends on time, not on frames, so it takes the same time and the same path at 60 and at 120 pictures a second.
- It can be caught and turned round at any moment, and goes on at the speed of the finger.
- The browser plays it by itself. Work such as loading an editor or updating a list waits until the movement is on its way or over.
- With "less motion" on, everything is in its place at once.

The app cannot choose the rate. Browsers on Android normally draw as fast as the screen. Safari holds pages near 60 a second unless that is switched off in its feature flags.

### The top of the screen

The bar is frosted glass (`.app-bar` in `app.css`). It only blurs while something is scrolled behind it, and not on a screen that is covered by another: blurring is the most expensive thing on the page.

The glass starts below the clock. The app keeps the status bar style `default`, because developers report that iOS 26 puts its own blur behind the clock with `black-translucent`. The colour there follows the theme through `apps/web/src/lib/barColour.tsx`, and only the theme: an iPhone takes up to half a second for it, which shows when one screen slides over another. So every screen begins in the colour of the page at its top. One with a colour of its own, such as an album, lets it come in below the clock.

### Appearance

- Colours come from `themeCss()` in `packages/core/src/theme.ts`, including own colours, custom accents, and a look the admin has locked.
- The nine text effects are the existing ones (`StreamedMarkdown.tsx`, `letterEffects.ts`).
- **Text effect, the Ramble switch and the look of the voice belong to the account.** The first time a signed-in browser has a choice and the account has none, the browser's choice is saved to the account.

## The assistant on the server

This is the foundation, the largest part, and useful without the app: on the web, closing the tab would no longer pause a task.

### Before stage 1, and still with the switch off

The loop (ask the model for a step, carry out its tools, ask again) runs in the browser, in `AIPanel.tsx`. The server does one step per call to `POST /api/ai/agent`, and **stops the model when the browser disconnects** (`openStream` in `routes/ai.ts`). File tasks can be resumed from their last saved step; Drive and Re:Search requests cannot. See [Background AI tasks](background-jobs.md).

### With the switch on

```
phone or browser ── ask ──▶ server: starts a run, answers at once with its id
        ▲                      │
        │                      ├─ model step ─ tools ─ model step ─ …   (nobody has to be watching)
        └── live events ◀──────┤
                               ├─ saves after every step
                               └─ done, or needs you ──▶ notification
```

- **A run belongs to the server.** Phones and browsers only watch it. Any number can watch, and leaving changes nothing. Only Stop stops it.
- **Coming back shows the whole answer so far, then goes on live.** Every event has a number. A client that reconnects gives the last one it saw and gets the rest, or the full current state when that is too long ago.
- **`ai_jobs` stays**, with its task list, pool and per-person bucket. The runner takes the place of the browser tab as the task's holder.
- **Pauses for you are part of a run.** A question, a change to approve, or the check before a web search that would reveal an attached file: the run saves itself and waits. A question or a change ends the run and may wait for days without taking room in the pool; your answer goes on in the same task. Two things are asked in the middle of the work, a search that would reveal an attached file and where you are: those wait up to 15 minutes, with their room in the pool, and then the work goes on without.
- **A server restart does not lose a run.** At start-up the server picks up runs whose holder is gone and continues from the last saved step. With several API servers, a lease in the database makes sure only one has it.
- **Nothing is done twice.** A run records each change before and after making it, and new files get their id beforehand, as Drive's steps already do. After a crash it checks instead of repeating.
- **Only what is on screen keeps a connection.** Without HTTP/2 a browser allows six for one site, so a chat out of sight asks every few seconds instead, and catches up the moment it is shown.
- **What is risky to open is opened apart.** Pictures are made smaller in a process of their own, and new documents are made in a thread of their own with a time limit, so a file made to do harm cannot stop the server for everyone.
- **Your exact position is never written down.** It stays in the memory of the run that asked for it, and the map service hears of the neighbourhood only.

### One loop, not two

The loop is moved out of `AIPanel.tsx` into `packages/core/src/agent/`, free of React and the browser. It gets what it needs from outside: a way to call the model, the tools, and a place to save and report. **The web then uses the same server runs**, first for Drive and Re:Search, then for files. A second copy for the phone would drift apart within weeks.

While this is new, an admin switch chooses where the assistant runs: *Server* or *Browser, as before*. The old way is removed one release after the new one has proved itself.

### Tools without a browser

The assistant's tools for every kind of file are in `packages/core` and know nothing of a page. The browser and the server (`apps/api/src/fileWork.ts`) both use them, so an edit comes out the same wherever it is made.

| | Where the tools are | What they work on when nobody has the file open |
| --- | --- | --- |
| **Drive, Re:Search** | `agent/drive.ts` | API calls, and a folder tree in memory |
| **Slides** | `slides/` | A copy of the shared document (Yjs) |
| **Sheets** | `sheets/`: `SheetStore` and its tools | The same. Formulas are worked out in a thread of their own, with a limit on time and memory |
| **Docs** | `docs/`: what a document is made of, and its tools | The same, read and written without an editor (`DocCopy`). `linkedom` reads the HTML |

- **A run works on a private copy** and hands on one change when you agree. Others can go on writing meanwhile. In Docs that also holds within the same paragraph; in Slides and Sheets the change is worked out again on the file as it is then.
- **Ctrl+Z takes it back**, for the person who asked, in the file they have open.
- **The preview is drawn by whoever looks**, from the state of the file that the assistant worked with.
- **What the server makes of Markdown is compared with what Chromium makes of it** in a permanent test (`apps/api/test/doc-tools.test.ts`), so the two cannot drift apart.
- **What would take long to read is turned away**: very long text or tables in one step, and quotes nested dozens deep. The model is told to go in smaller steps.

Slides and Sheets also let the model look at a picture of its work, which is drawn by a browser. On the server the existing written checks are used instead, at first. If results get visibly worse, drawing on the server is added.

### Test (a): Docs without a browser

**Done on 2026-12-25. It works.** The real Docs tools (`docs/agent.ts`) ran in plain Node, with no `window` or `document`, and in Chromium the way a background task runs today. Both started from the same document, with lists, checklists, a table, a picture, code, links and styled text.

- **336 of 337 cases gave exactly the same document**, the same descriptions and the same refusals: 37 written by hand, covering all 14 editing tools and wrong requests, and 300 random batches of edits.
- **The one difference is a fault in the browser**, not on the server. If the very first change to a freshly opened document empties it completely, the editor shows it empty but the change is not saved (`ySyncPlugin` in `@tiptap/y-tiptap` 3). Clicking into the text first avoids it, so it mostly concerns the assistant's background tasks. To be fixed on its own.
- **Typing at the same time** as the assistant lost nothing, also in the same paragraph, and its change could be undone by itself.
- **Long documents** are no problem: with 3,000 blocks, opening, changing and saving took about 0.2 seconds, and the change that is sent was 44 bytes.

What stage 5 had to do for Docs:

1. **Pass in the HTML reader.** Turning Markdown into document content was the only line of the tools that had to change. `linkedom` is small and enough, with one correction: it reports a missing attribute as empty text, where a browser reports none. `happy-dom` needs no correction but is much larger.
2. **Split the preview.** The text for the model and the drawn comparison are made together today, and drawing needs a page. The same split is needed for Drive.
3. **Scale pictures on the server** before the model sees them, which a canvas does today.
4. Turn this comparison into a permanent test, so the two ways cannot drift apart.

Not tested: saving a drawing's file (the address was made up), reading drawings, and a real AI model choosing the edits.

### Test (b): a real iPhone

**Done on 2026-12-25. Everything worked.** An installed test app (`scripts/phone-test`) on an iPhone with Safari 27.4, over Tailscale with its own `https` address:

| | Result |
| --- | --- |
| **Lock** | The server gave out nothing while locked. Face ID opened by itself on return, with no tap; 3 seconds until unlocked |
| **Passkey** | Made on the phone, and synced to the person's other devices |
| **Notification** | 1.3 seconds from server to phone. Tapping it opened the app |
| **Notification with Tailscale off** | Arrived as well, in 0.9 seconds |
| **Answer while away** | 38 seconds away, then complete: nothing missing or doubled, caught up in 0.1 seconds, with its notification |
| **Microphone** | What was said before leaving was kept. iOS mutes the microphone while the app is away; the same recording went on afterwards, with no new permission question |

What this changes:

- **The sign-in came along from Safari** when the app was added to the home screen, so a sign-in code is needed less often than expected. The app then gives itself a session of its own on first opening, so that it has its own lock and its own line in the device list.
- **Recordings are `audio/mp4` with AAC**, cut into pieces that cannot all be read on their own. The server joins them, or the app starts a new recording for each piece.

Not tested: an Android phone, older iPhones, and iOS closing the app during a long absence. That last case was tried in Chromium only, where the answer was picked up again.

### Rules it must keep

- A run acts **as the person who started it**. Every read and change goes through the same access checks as today (`resolveAccess()`), checked again at each step, so access that is taken away counts at once.
- Changes based on the web, and new files and changes in Drive, **always wait for a person**, as now.
- What a web page or a file says is material, never an instruction that widens what a run may do.
- Disabling a person stops their runs. Signing out on one device does not.
- Time, steps and tokens are limited per run, since nobody may be watching.

## Chats, Re:Search and Drive

One assistant, three ways in. It is the assistant that Drive and Re:Search already share.

- **Chat** can use everything: your files, the web when switched on, and Drive.
- **Re:Search** is the same chat in Research mode. It reads more, keeps its sources, and shows numbered references, the source list, **Make a document** and **Check the facts**.
- **Drive** shows your files. What you ask there starts a chat that knows which folder you were in.

### Where chats are kept

Chats use the existing `research` tables, with a new `kind`: `chat` or `research`. That brings the turns, sources, trash, zip download and storage limits along.

- **Chats are kept until you delete them.** They go to the trash first, as topics do. A swipe to the left on a chat in the menu, or on a topic, does it: a short one shows a button, a long one does it at once, and Undo takes back all that went one after another. On these rows the swipe is theirs, so the menu closes with a swipe or a tap beside them.
- **Files and folders in Drive go the same way**, if they are the person's own. The Trash view in Drive restores them or, after asking once more, deletes them forever. Rows of files shared by others do not move, and the swipe does there what it does on the rest of the screen.
- **"Research this"** turns a chat into a topic without starting over.
- Quick questions asked on the web keep their 7 days. Continue one in the app and it becomes a chat.
- The web gets the same list of chats, so a chat can start on the phone and end at a desk.
- Titles come from the first question. You can rename them.
- Where an admin has switched off saving research, chats are not kept either: a chat lasts until its answer has been read, for a day at most, and the app says so.

## Files on the phone

| | See | Change by hand | Ask the assistant |
| --- | --- | --- | --- |
| **Docs** | The text in one readable column | Tap a paragraph to edit its words | Everything else |
| **Sheets** | The grid, with fixed headings and tabs | Tap a cell to edit it in a bar above the keyboard | Everything else |
| **Slides** | Slides below each other; tap for full screen | Tap a text box to edit its words | Everything else |
| **PDFs, pictures and other files** | Preview, download, share | | Questions about it |

- Changes, by hand or by the assistant, go into the live document, so others see them at once and version history has them.
- Undo takes back your own last change, also one made by the assistant.
- Pages, borders, formulas and layouts have no buttons on the phone. **Open full editor** leads to the web version.

How it works (`apps/web/src/components/app`):

- `LiveFile.tsx` is the frame: the live document, its states, Undo and the way to the full editor. `DocFile.tsx`, `SheetFile.tsx` and `SlidesFile.tsx` show the content and are loaded when first needed; they use the web editors' own parts, so both draw a file the same way. `FileScreen.tsx` and `PdfPages.tsx` show uploads.
- `AskFile.tsx` is the box below. The request runs on the server like one from the web panel, and always waits for an OK. The box is one line while nobody writes in it, as the file is what the screen is for.
- Typing by hand is saved as it is typed. "Done" only puts the keyboard away.
- What the assistant changed for you is scrolled into sight.
- A file is not kept on the phone. The one exception is what the web version does too: changes that cannot be sent, because the connection is gone, wait in the browser's storage together with that document, until the server has them. Then the copy is deleted.

## Notifications

They work out of the box. The server makes its own keys (VAPID) the first time it starts and keeps them encrypted. There is nothing to configure and no account to make.

| When | What it says | With **Show what it is about** on |
| --- | --- | --- |
| An answer is done | Your answer is ready | The chat's title, and how the answer begins |
| A change waits for you | Something needs your OK | The title, and the change: "Create folder Taxes" |
| The assistant has a question | The assistant has a question | The title, and the question |
| It could not finish | A task could not finish | The title |

- **No content by default:** no title, file name, person or question. Tapping one opens the right chat, after unlocking.
- **Show what it is about** is a switch in Settings › Notifications, off at first and set for each device by itself: yes on the tablet at home, no on the phone in your pocket. It says next to it that the text can then be read on the lock screen. The server decides what goes into the message, so with the switch off the words never leave it.
- Asked for **at the first moment it helps**: when an answer takes longer than 8 seconds, the app offers it once, above the message box. Phones only allow the question after a tap, so leaving the app cannot bring it up.
- Not sent when you are looking at the app: while it is in front on one device, the others wait a minute, in case you see it there. A computer that was left on does not count: after three minutes without a touch, nobody is there. A new one replaces the last one **about the same chat**.
- Each device is listed in Settings and can be switched off there. Signing out removes it.

**What Apple and Google learn:** that your server sent something to your device, and when. The text is encrypted for the phone, so they cannot read it with either wording. It is generic by default so that a lock screen gives nothing away. The contact address that push services ask for is the project's website, not your server's name.

**Email** needs the mail settings that already exist. It is off until you turn it on, and only sent when no device of yours can get notifications: once per task, for tasks that took more than two minutes and that you have not looked at ten minutes later. It always holds the generic sentence and a link, also with the switch on, because mail is not encrypted.

## Face ID and signing in

Both use **passkeys**, the standard behind Face ID, Touch ID and Android's fingerprint and face unlock. Your face or finger never leaves the phone. The server stores only a public key.

### The lock

- Off until you switch it on in Settings › Face ID and lock, for each device by itself. Then the app locks after **5 minutes away**. You can choose at once, 1, 5, 15 or 60 minutes. "At once" leaves ten seconds to come back, because the camera and the photo picker count as leaving too.
- It also locks when the app stays open and nobody touches it, after the same time but not within five minutes.
- **The server enforces it.** It remembers when each phone was last in use. After the set time it answers nothing but "locked" to that session, until a new Face ID check passes. A cover on the screen alone could be got around.
- Only real use counts. Live connections and automatic requests do not keep it open.
- Locking also closes live connections to documents, since those use a ticket of their own (`routes/collab.ts`).
- The app covers its content the moment it goes into the background, so the app switcher shows little. Phones do not guarantee this for web apps.
- **Your password always works** if Face ID does not. Too many tries are slowed down, as at sign-in.
- Runs go on while the phone is locked.
- **Unlocking is not enough to weaken it.** A longer time, switching the lock off, a new passkey, removing one and making a code for another phone ask once more who you are. That then holds for five minutes. A shorter time asks nothing.
- When an iPhone adds the app, Safari stays signed in beside it, without a lock. The lock screen of the settings says so, and signs Safari out with one tap.

### Signing in

- With a passkey: open the app, look at the phone, done. Passkeys sync through iCloud Keychain or Google Password Manager, so one made on a computer may already be there.
- With a password, as now.
- With a **code from the computer**: Settings > Phone app shows a code that works once, for five minutes. You scan it or type it on the phone, and confirm on the computer, which says what kind of phone is asking. This is for a phone that is not signed in yet: when you add the app from a Safari that is, the sign-in [came along](#test-b-a-real-iphone).
- Settings lists your passkeys and signed-in devices, in the app and on the web (Settings > Signing in), with a button to remove each. Adding or removing a passkey asks for your password or an existing passkey.

### What it needs

An `https://` address with a **name**, such as a domain or a Tailscale name. Passkeys, push and the microphone do not work on a plain `http://192.168.…` address. A passkey belongs to one name, taken from `PUBLIC_WEB_URL`, so changing that name means making new passkeys. On an address that cannot do this, the app says so, links to the guide, and works with a password and without notifications.

## Ramble

Talk the way you think. The assistant turns it into a clear request, which you can change, send, or swap for **your exact words**.

- Uses the existing speech service (`/api/ai/transcribe`) and the `speech.ramble` task. The sound goes to your server and is not kept.
- The microphone only shows when a speech service is set up.
- **Recording stops when you leave the app.** Phones do not let a web app record in the background. So speech is sent in short pieces as you talk, and what was said so far is still there when you come back.
- A call or another app taking the microphone ends the recording in the same careful way.

### What speaking looks like

The same on the web and on the phone, in every place with a microphone.

- **The microphone takes the arrow's place while the message box is empty.** Ramble slides out of it when it is pressed, so the line itself is left to the voice.
- **A line of light runs round the box.** With Ramble a second one, in a second colour, runs the other way. Both are moved by `transform` alone (`VoiceLight.tsx`).
- **The voice is written into the line, and the words rise out of it.** `apps/web/src/lib/voiceInk.ts` draws both on one canvas over the text. Layout is read only when the line has changed, never for a picture alone. On a phone slowed down four times, a picture takes about 2 ms of script, and 7 ms at most; a 120 Hz screen allows 8.3 ms.
- **The drawing is never part of the text.** Nothing of it is saved, and others in the same document see only the words.
- **Waves or bars** is a choice in Appearance, kept with the account.
- **Compacting is shown, not announced.** When a conversation outgrows its room, some of its words are squished into the bar of the counter. It plays while the model reads, the first time a chat is made shorter and when room is made in the middle of a request, not with every request after that. Two effects to choose from, kept with the account.
- **One slim line at rest, two lines in use.** A tap opens the message box together with the keyboard, and leaving it empty closes it (`components/editor/useSlim.ts`, `lib/reshape.ts`). It never grows with the text: longer text scrolls inside with a soft upper edge. The counter is one line as well.
- **Options are a sheet, like the one that adds files** (`components/editor/Options.tsx`): the model, [the anonymizer](anonymizer.md), web search and the rest, on cards. It is pulled down to close it. On the web, where nothing is pulled, they slide up over the box and have a small × instead.
- **The light round the box** when it appears is a finished strip that moves behind a ring (`.app-shine` in `app.css`), so no picture is painted anew for it.
- **Files are added to Drive from Drive's own box.** The plus puts photos, camera shots and files into the open folder, with their progress in the list.
- **While the assistant works, a counter takes the box's place**, with tokens a second and the context used (`components/editor/Counter.tsx`, for the app and the web version). Both have the same height, and Stop is where Send was. A tap brings the box back for another message; left empty, it makes room again. A question or a change to approve brings it back at once. On the web the hidden box keeps the cursor, so typing goes straight on.
- With reduced motion, words appear at once and the wave stands still.

## Installing it

| | How |
| --- | --- |
| **Android** | An **Install** button in the app, which opens the phone's own question |
| **iPhone** | A short guide with pictures: Share, then **Add to Home Screen**. Apple offers no button for this |
| **From a computer** | Settings > Phone app shows a QR code with the address |

- Name, icon and colours come from the workspace's branding.
- iPhone notifications need iOS 16.4 or later, and the app on the home screen.
- The app updates itself when the server does. If a version is too old to talk to the server, it reloads, and never while you are typing.

## Security summary

| Risk | What protects |
| --- | --- |
| Someone picks up an unlocked phone | The lock, enforced by the server |
| A phone is lost | Remove the device from a computer: its session, notifications and lock end at once |
| Chats left behind on the phone | **Built.** Chats and files are not stored on the phone, except a file with changes that could not be sent yet: it waits in the browser's storage and is deleted once they are. The service worker (`apps/web/public/app-worker.js`) keeps only the app's own code, and answers nothing else from memory. Unsent text is kept in memory only |
| A lock screen or push service reveals something | Generic wording unless the person switches that off for the device, and encrypted either way |
| Someone sends the server a false push address, to reach machines inside the network | Only the known push services are accepted, over https, with no redirects |
| Passkey requests are replayed or forged | One-time challenges, a check of origin and name, and user verification required |
| Sign-in codes are guessed or passed on | Single use, five minutes, limited tries, confirmed on the computer |
| A web page tries to steer the assistant while nobody watches | Changes from the web wait for a person; a run can never do more than its owner |
| Runs pile up | The existing pool and buckets, plus limits on time and steps |
| A script is slipped into the app | **Built.** A strict content security policy on everything under `/m` (`apps/web/src/proxy.ts`): only scripts the server marked for this one visit run. Pictures from the web and live connections to another address stay possible, because documents opened from the app need them. An answer can hold no picture and no HTML of its own, so its words cannot send anything out by loading one; a test guards that |

**What "encrypted" means here.** Everything between phone and server is encrypted (https), and so are push messages. The server itself can read chats, because the assistant works on them there. On the server's disk they are as safe as the disk, so use disk encryption. If an admin connects an outside AI service, that service sees what it is sent. The app says which kind is in use: *on your network* or *an outside service*.

## New tables and endpoints

All internal to GleamSuite, signed-in only, not part of the public API. Names may change while building.

| Table | Change |
| --- | --- |
| `research` | New `kind` |
| `ai_runs` | **Built.** One request on the server: what was asked, how far it is, what there is to see of it, its lease and its last event number. Apart from `ai_jobs`, because one task may take several requests: its answer to a question is the next one. The working copy is cleared a day after the end |
| `users` | **Built:** text effect, Ramble, and whether to send an email when no device can be told |
| `sessions` | **Built.** App or browser, device name, last real use, when it was in front and when it was left, after how long it locks, and when its person last showed who they are |
| `push_devices` | **Built.** Address and keys for one device, encrypted, and whether it shows what a message is about; tied to its session |
| `passkeys` | **Built.** Public key, counter, name, last used |
| `auth_challenges` | **Built.** The questions a passkey answers: used once, for three minutes, for one purpose and one session |
| `device_codes` | **Built.** Codes for signing in a phone, kept only as a hash |

| Method and path | Does |
| --- | --- |
| `GET /api/chats` | Your chats, newest first, with search. Opening, renaming, deleting and restoring one is the same as for research |
| `PUT /api/settings/app` | Switches the app on or off for everyone. Admins only |
| `POST /api/ai/runs` | Starts a run, in a new or existing chat. Answers with its id at once. The client sends a key, so a retry on a bad connection does not ask twice |
| `GET /api/ai/runs/:id/events` | What has happened since event *n*, then live. With `once=1` only what there is |
| `GET /api/ai/runs?research=…` | The request in a chat that is still open |
| `POST /api/ai/runs/:id/say` | A message for a run at work, or the answer to what it asks on the way |
| `POST /api/ai/runs/:id/answer` | Answers a question |
| `POST /api/ai/runs/:id/decide` | Approves or discards proposed changes |
| `POST /api/ai/runs/:id/stop` | Stops it |
| `POST /api/ai/runs/:id/seen` | It was looked at, so no device needs telling |
| `POST /api/auth/use`, `/away` | The app is in front, or was left |
| `GET`, `PUT`, `POST /api/auth/lock` | Whether this device is locked, its time, and lock now |
| `POST /api/auth/unlock`, `/confirm` | Opens the lock, or shows who you are before a change to it. By passkey or password |
| `/api/auth/passkeys/…` | The question for a passkey, signing in with one, and adding, renaming and removing them |
| `/api/auth/code/…` | A code for signing in on the phone: making it, using it, agreeing to it |
| `GET`, `DELETE /api/auth/devices` | Signed-in devices |
| `GET`, `PUT`, `DELETE /api/push`, `POST /api/push/test` | Notifications on this device |

A locked session gets the answer **423** to everything but its own unlocking, and a change that needs a fresh check gets **428**. The web client holds such a request back and sends it again when the check has passed (`apps/web/src/lib/lock.tsx`). One test walks through every address of the API and fails when a new one answers a locked session.

New libraries, both for the API: `web-push` and `@simplewebauthn/server`, with `@simplewebauthn/browser` for the web. All are open source and call no service of their own. Each is checked for licence and upkeep before it goes in.

**Where the code goes**

- `packages/core/src/agent/`: the loop and the tools, without React.
- `apps/api/src/runner.ts`, `routes/runs.ts`: runs, leases, live events. `push.ts`, `passkeys.ts`: as named. `tell.ts`: who is told what, and when. `auth.ts`: the lock itself.
- `apps/web/src/app/m/`: the app's screens, in the existing web project, sharing `packages/ui` and the same sign-in.
- `apps/web/src/components/app/`: what the screens are made of. `nav.ts` is the way through them, `chat.ts` a chat and its request, `Glide` (in `src/lib/`) the feed.
- `apps/web/src/app/m/app.webmanifest/` and `m/icon/`: name, colours and icon, from the workspace's branding. `public/app-worker.js`: a small hand-written service worker, for the app's own code and for push.
- `apps/web/src/lib/presence.tsx`: tells the server that the app is in front. `lib/lock.tsx`: the cover and the lock. `lib/passkeys.ts`: Face ID in the browser.

## Build order

Each stage is finished, tested and usable before the next one starts. Stage 1 is the largest.

| Stage | What | Done when |
| --- | --- | --- |
| **0. Two small tests** | (a) The Docs tools without a browser. (b) On a real iPhone and Android phone: push, passkey, microphone and live events in an installed app, through `https` | Both are proven, or this plan is changed. **Done: both work**, (b) on an iPhone. Android is still to be tried |
| **1. Assistant on the server** | The shared loop, runs, live events, restart, pauses. Drive and Re:Search use it, on the web, behind the switch | Close the browser in the middle of an answer, restart the server, come back: the full answer is there, and nothing was done twice. **Built and tested**, also with the server killed instead of restarted. Off until an admin switches it on in Settings › AI |
| **2. The app and chat** | App screens, chats that are kept, several at work at once with a banner when one needs you, streaming, gliding feed, Appearance, text effect on the account, Re:Search and Drive, install guide | A day of real use for questions and research without needing the web version. **Built, and tested in Chromium at phone size** with a stand-in for the AI model. Still to do: that day, on a real iPhone, and Safari's engine in the automatic tests |
| **3. Notifications** | Push, device list, the switch for generic or specific text, email fallback | On a fresh install, with nothing configured, a locked phone says "Your answer is ready", and nothing more. With the switch on, that device names the chat, and others stay as they were. **Built, and tested in Chromium** with a stand-in for the push service that decrypts what it gets. Still to do: a real iPhone and Android phone |
| **4. Face ID** | Passkeys, the lock, device code, removing devices | With the phone's cookie and no Face ID, the server gives out nothing after the set time. **Built, and tested in Chromium** with a software Face ID. Still to do: a real iPhone and Android phone |
| **5. File assistants on the server** | Slides, then Sheets, then Docs | "Add a total to my budget" from the phone, app closed, is done or waits for approval. **Built, and tested in Chromium** with a stand-in for the AI model, for all three kinds of file. Still to do: a real model, on a real phone |
| **6. Files on the phone** | Reading and small edits | Fixing a typo or a number takes a few seconds, and someone at a computer sees it live. **Built, and tested in Chromium at phone size**, with a second browser watching and with long files on a slowed-down processor. Still to do: a real iPhone and Android phone, above all the keyboard |
| **7. Ramble** | Voice in the app, kept when interrupted | Half a minute of rambling, with an app switch in the middle, becomes a good request. **Built ahead of stages 5 and 6, and tested in Chromium at phone size** with an artificial voice. A button in the app's box swaps the summary for your exact words and back. Still to do: the app switch on a real iPhone and Android phone |
| **8. Polish and release** | Every state of every screen, accessibility, speed, a security review, README and website | See below |

Work that Drive hands to a file runs on the server as well. Only when the server cannot begin it, for example because too much is going on already, does it run in the open app as before, and the app says so. The app stays a **preview, behind an admin switch**, until stage 8.

### How it is tested

- **Automatic:** API tests for runs (disconnect, reconnect, restart, two servers, stop, revoked access), the lock, passkeys and push addresses. The shared loop gets tests with a scripted model. Browser tests walk through the app at phone size in Chromium and WebKit.
- **The keyboard:** an iPhone tells the page its new height once, just after the keyboard set off. What is seen follows the keyboard's own curve, measured from a recording of a real one (`KEYBOARD` in `packages/core/src/phone.ts`, `apps/web/src/lib/keyboard.ts`). iOS 26 also takes the height of the clock's bar off twice for an app on the home screen; `heightAbove` puts that right, only where the phone says more is covered than a keyboard can cover.
- **By hand, before every release:** an iPhone and an Android phone. Installing, push, Face ID, microphone and keyboard cannot be judged in a simulator.
- **Existing tests and the web version keep working** at every stage.

### Ready to release when

- The new chat shows within a second of opening on a two-year-old phone on home Wi-Fi. **0.3 to 0.5 seconds** in Chromium, slowed down four times. Still to do: a real phone.
- The feed never jumps while text arrives, also with 200 messages in the chat. **Measured** while following an answer and while reading further up.
- Switching apps 20 times during an answer loses nothing. **Tested** with the connection cut each time: every word once, live and after a reload. Still to do: a real phone.
- After an hour in the background, an old chat opens on a real iPhone without closing the app. Seen to fail with 0.9.6. A request without an answer is now asked again after 5, 8 and 20 seconds, but how Safari treats a connection that died in its sleep can only be tested on the phone.
- Everything can be reached with VoiceOver and TalkBack, and works at the largest text size. **Every screen passes the automatic check** (axe, WCAG 2.2 AA) in light and dark, with the text size Small and with text nearly twice as large. Still to do: VoiceOver and TalkBack themselves.
- The app works in Safari's engine. **Tested** in WebKit on Linux: every screen, a chat with the counter, and a change by the assistant to a document, a spreadsheet and slides. That showed the end of a run arriving late, which is fixed. Drawing speed says nothing there without a graphics chip.
- The security review has no open findings. **Done**: nothing serious; four medium and nine small gaps, all closed, with tests for the lock, passwords, searches, changes from the web and limits.

## Risks

| Risk | What we do |
| --- | --- |
| Taking the loop out of a 3,800-line component breaks the web assistant | Move it in small steps with tests around each, keep the switch, and remove the old way late |
| The server's edits to Docs come to differ from the browser's | The comparison from test (a) stays as an automatic test |
| Many installs have only `http://` and an IP address | The app says what is missing. A guide for a domain or Tailscale comes with it |
| Apple changes what web apps may do | The app still works as a website, and the server part serves a store app later |
| Small local models are slow | That is what the server and notifications are for |
| The server cannot reach the internet | Push is impossible then. The app shows results when opened, and email can go through a local mail server |

## Not in this version

- **Apps in the App Store and Google Play.** They would need developer accounts and add vibration and easier installing. The server part would stay the same.
- **Messages through Telegram, Signal or others.** If they come, only as generic notices, never as a chat.
- **Working offline.** It would mean storing chats on the phone.
- **The public API and webhooks.**
- **Full editors on the phone.**

## Open questions

Each has a proposal, used unless you say otherwise.

1. **Should the phone's browser also get the roomy layout?** Proposal: yes, after the app has proved itself. Then there is one phone design, not two.
2. **Can an admin require the lock for everyone?** Proposal: yes, as one switch, with a longest allowed time. In stage 8: until then each person decides for their own devices.
3. **Should chats be deleted automatically after some time?** Proposal: no. Perhaps later, as something you choose yourself.
4. **Voice without a speech service?** Proposal: no microphone button. The phone keyboard's own dictation still works, but may send speech to Apple or Google.
