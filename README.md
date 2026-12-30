# GleamSuite

An open-source, self-hostable office suite: **Drive**, **Docs**, **Sheets** and **Slides** with real-time collaboration, sharing, version history, comments and a pluggable AI layer. MIT licensed.

> **Status: early (0.3). Expect bugs.** GleamSuite is built and maintained by one person. The core works end to end and is covered by tests, but it is new, and it will have bugs that have not been found yet.
>
> - **Keep backups**, and do not make it the only copy of anything you cannot afford to lose. See [Backing up](#backing-up).
> - **Keep it off the open internet for now.** Run it on your own network or behind a VPN such as Tailscale. See [Security](#security).
> - It is not a drop-in replacement for a mature office suite. See [What is and is not here](#what-is-and-is-not-here).
> - It comes as is, with no warranty ([MIT license](#license)). Found a bug? [Tell me](#reporting-bugs).

## Features

| Area | What you get |
| --- | --- |
| **Drive** | Folders, drag-and-drop moves, chunked uploads with progress, downloads, trash and restore, starred files, templates that show what they make before you pick one, version history, full-text search over names and document contents, filters, per-user storage quotas |
| **Docs** | Rich text (headings, lists, tables, images, embeds), charts from a spreadsheet, a table or typed numbers, live cursors, comments with @mentions, suggestion mode, find and replace, header, footer and page numbers, table of contents, DOCX import/export, PDF text import, print to PDF |
| **Sheets** | Virtualized grid, formula engine running in a Web Worker (nearly 100 functions, references across tabs, real dates), 23 currencies and nine date formats per cell or for the whole spreadsheet, merged cells, borders, wrapped text, filters, frozen rows and columns, dropdown cells and data validation, charts of ten kinds, pictures, conditional formatting, pivot tables, CSV and XLSX import/export |
| **Slides** | Drag-and-drop canvas with rotation, text with lists, links and mixed formatting, tables, shapes and connectors for diagrams, layouts, themes and a master slide, charts made from a spreadsheet that grow while you present, images/video/audio, slide transitions, presenter view with notes and timer, PPTX import/export, print to PDF |
| **Collaboration** | CRDT sync (Yjs) over WebSocket, presence, offline-tolerant merging, automatic and named versions |
| **Sharing** | Owner / Editor / Commenter / Viewer roles, inherited from folders; share links with optional password and expiry |
| **AI** | Anthropic, OpenAI, Ollama or any OpenAI-compatible endpoint, set by environment variable or in Settings; an assistant in Docs, Sheets, Slides and Drive that edits from a plain request and shows its changes before applying them, including finding and fixing broken formulas across tabs and drawing clip art; per-user token usage |
| **Branding** | Workspace name and header logo (SVG/PNG/JPG, separate dark-mode logo) from a settings page |

## Quick start with Docker

Requires Docker with Compose v2.

```bash
git clone https://github.com/Syirrus/gleamsuite.git
cd gleamsuite
./scripts/install.sh
```

The script writes a `.env` with generated secrets and runs `docker compose up -d --build`, which starts Postgres, Redis, the API and the web app (uploaded files are kept on a Docker volume). Open <http://localhost:3000> and register: **the first account becomes the workspace admin**. After that, sign-up is closed and you add people under Settings > People.

Useful commands:

```bash
docker compose logs -f        # follow logs
docker compose down           # stop (data is kept in volumes)
```

### Installing from images (TrueNAS, Portainer, any Docker host)

No source code and no build: [`docker-compose.images.yml`](docker-compose.images.yml) downloads ready-made images. It needs a 64-bit Intel/AMD or ARM machine; versions 0.4.0 to 0.8.1 come for Intel/AMD only.

1. Open `docker-compose.images.yml` and change the four values at the top: a long random secret, a database password, and the address of the machine twice (once for the web page on port 3000, once for live editing on port 4000). Use the machine's name or IP address, not `localhost`.
2. Start it:
   - **TrueNAS** (24.10 or newer): Apps > Discover Apps > the menu next to **Custom App** > **Install via YAML**. Give it a name, paste the file, and save.
   - **Anything else**: `docker compose -f docker-compose.images.yml up -d`
3. Open the web address and create the first account. It becomes the admin.

Documents and uploads are kept in two Docker volumes. To keep them in datasets of your own instead, replace `pgdata` and `filedata` in the file with paths, as the comments there show; the uploads folder must be writable by user 1000.

To update, back up, then pull the new images and restart (on TrueNAS: the app's **Update** or **Edit > Save**). After the first save TrueNAS writes the shared settings at the top of the file out into each service, so change addresses such as `PUBLIC_WEB_URL` under `api:` > `environment:` from then on.

### Updating

```bash
./scripts/backup.sh           # first, always
git pull
docker compose up -d --build
```

The database is brought up to date by itself when the API starts. Nothing in `.env` needs changing unless [CHANGELOG.md](CHANGELOG.md) says so for the version you are moving to. The version an install runs is shown at the bottom of Settings.

### Putting it on a domain

Browsers talk to two things: the web app (port 3000) and the collaboration WebSocket on the API (port 4000, path `/ws`). The web app passes `/ws` on to the API as well, so a proxy that sends everything to port 3000 and lets WebSockets through is enough. With many people, route `/ws` to the API directly, as below. Put a TLS reverse proxy in front, then set in `.env`:

```bash
PUBLIC_WEB_URL=https://suite.example.com
PUBLIC_WS_URL=wss://suite.example.com/ws
```

Caddy example:

```
suite.example.com {
    reverse_proxy /ws/* api:4000
    reverse_proxy web:3000
}
```

### Translations of a document

In Docs, **File > Translate into a linked document** makes a copy beside the original and has the AI translate it, keeping the formatting. Make one per language. The original is not changed.

- Documents that have translations show a language menu in the header to move between them.
- Each translation is an ordinary document with its own history, sharing and comments.
- When the original changes, the translation shows a notice the next time it is opened. **Update translation** has the assistant retranslate just the changed paragraphs and marks the translation up to date when it finishes; Undo takes the changes back. Paragraphs that did not change are left alone. In the language menu, a translation that is out of date is marked "(behind)".
- Changes flow one way, from the original to its translations. Pictures and very long tables are left untranslated.

## Working with several files in Drive

Select files and folders as in a file manager: tick the boxes, or click one and Shift + click another for everything in between, or Ctrl + click (⌘ + click on a Mac) to add one at a time. Then drag any of them to a folder, to a folder in the path at the top or to the Trash, and they all go along. After a move to a folder, **Undo** in the message at the bottom puts them back; what went to the Trash can be restored from there.

Right-click a file, a folder, several selected items or the empty space for a short menu: open, cut, copy, paste, select all, rename and move to trash, with the rest under **More…**. The usual keys work too: Ctrl + A, X, C and V (⌘ on a Mac), F2 to rename, Delete (⌘ + ⌫ on a Mac) for the trash and Esc to let go of the selection. Inside documents and text boxes the browser's own menu stays, with its spelling suggestions.

The same actions sit above the list while items are ticked: **Move to** a folder, **Cut** or **Copy** them and **Paste here** in another folder, or **Move to trash**. In the trash, ticked items can be restored or deleted for good. Folders cannot be copied yet.

## Spell checking

Docs, Sheets and Slides underline misspelt words as you type, using the browser's own spelling checker and dictionaries. Switch it off or on under File (Docs), Tools (Sheets) or Deck (Slides); the choice is remembered in that browser. Formulas in Sheets are not checked.

The text cursor glides as you type, in documents, slides, cells and other text fields. Its speed, blinking, width and colour, and how new letters come in (at once, fading in, or like ink), are chosen under Settings → Appearance → Typing and remembered in that browser. It is not used on phones and tablets, or when your system is set to show less motion. In Docs, File → Focus mode dims everything but the paragraph you are writing.

The assistant's answers can appear in nine ways: the soft fade they start with, or slot machine, fire, rain, assemble, ember, ripple, scramble and glitch. Choose one under Settings → Appearance → Text effect, where a sample plays; the choice is remembered in that browser. With reduced motion switched on in the system, answers appear plainly.

## Thinking level and context

In **Settings > AI**, an admin sets the **thinking level** for everyone (Model default, Off, Low, Medium, High). What each level does depends on the model: many local models only tell Off from the rest. The assistant panel shows how much of the model's **context** the conversation uses. The size is read from LM Studio when it is the AI service, and is known for Claude models; for other services an admin can type it in. The size itself is set where the model is loaded.

## Managing people and AI requests

**Settings > Admin: people and AI** (admins only) shows:

- **AI requests running now**, across the workspace, with who started each, in which file, and for how long. **Stop** cancels one at the AI service and tells the person.
- **People**: set a storage quota, make someone an admin, **set a new password** for them, **email a reset link** (when outgoing mail is on), or **deactivate** the account. A deactivated person is signed out and cannot sign in; their files and shares stay, and the account can be reactivated.

## HTML pages

An uploaded `.html` file opens from Drive as a running page, and is shared like any other file. It is meant for
single pages built around data, such as a dashboard or a report with charts, not for websites.

- **Libraries:** Chart.js, Tailwind CSS, three.js, D3, Matter.js and React ship with GleamSuite. A page loads Chart.js with `<script src="/kit/chart.js"></script>`; the others are `tailwind.js`, `three.js`, `d3.js`, `matter.js` and `react.js` there.
- **One file:** styles, scripts and data go in the file itself; pictures and fonts must be embedded (data URLs).
  Pages can be up to 5 MB.
- **Cut off:** a page runs in a sandbox with an origin of its own. It cannot read the viewer's session, cookies or
  files, cannot call the GleamSuite API, and cannot load from or send to any other server (no CDN scripts, no
  remote pictures, no forms, no calls between browsers). A script that the page adds while it runs is left out: its
  code has to be part of the file. What a page tries and is refused shows in a notice above it, as do its script errors.
- **Still a stranger's page:** it can display anything, so the viewer bar names who made it and warns against
  typing a password into it.

## Outgoing mail

An admin can connect a mail server (SMTP) in **Settings > Mail**, or set `SMTP_URL` and `MAIL_FROM` in `.env`. With mail on:

- people get an email when a file is shared with them;
- the sign-in page offers **Forgot your password?**, which sends a link that works once, for one hour;
- every editor has **Email this file**, which sends a link and, if wanted, a copy as a Word, Excel or PowerPoint file.

GleamSuite only sends mail. It has no inbox.

## Adding messages while the assistant works

You can keep typing while the assistant is busy, in Drive, Re:Search, Docs, Sheets and Slides alike.

- **Enter queues** the message. It waits above the box and starts by itself, as its own request, when the work before it is done. Until then you can edit it, remove it or press **Send now**.
- **Send now** (or Ctrl + Enter, ⌘ + Enter on a Mac) hands it to the assistant at its next step, without stopping the work. The assistant says how it takes it: worked into what it is doing, or up next as its own request. When it is just finishing an answer, the message starts right after. In simple mode it is always worked in.
- The queue holds while changes wait for your approval or the assistant has asked you something, because a new request would replace them. After **Stop** or a failure it is paused until you press **Continue**.
- The queue carries on when you close the panel or move to another screen. In Docs, Sheets and Slides it comes back with the task after a reload; in Drive and Re:Search a reload ends the task and its queue.

## Re:Search

**Re:Search** answers questions from the web, with its sources, through your own [SearXNG](https://github.com/searxng/searxng) instance. An admin connects it in **Settings > AI**. The assistants in Drive, Docs, Sheets and Slides can search too, when you switch **Web** on in their panel.

- **Every topic is one page to read.** Each question is a heading with its answer below it, and all of them stay open. Click a number behind a link to see that source in the list beside the answers. The line under a question shows what was done for it.
- **Quick or Research.** Quick is for a recipe, a place or a simple fact: a short answer from a page or two. Quick answers are not listed in your topics and are deleted after 7 days. Research reads more pages, more still with **Deep** switched on, and keeps everything. **Research this** under a quick answer turns it into research without starting over. In a topic you can ask a quick question in between; it is kept there too.
- **Your topics are on the start page and in the side menu.** Each has an address of its own, so Back, a reload and a bookmark work. Open one to go on where you left off. **Sources** at the top shows the pages, PDFs and files it was answered from. Click its title to make a document, spreadsheet or presentation from it, or download one topic or all of them as a zip that opens without GleamSuite. Only you can see them.
- **Check the facts** is under every answer in research. It shows which sentences the sources back up and which need a look. Mark one right or wrong, or add a correction that is sent to the assistant for you, and save the checked answer as a document. It compares wording and figures with the sources; whether a source is right is still yours to judge.
- **Long conversations keep working,** here and in the assistants of Drive, Docs, Sheets and Slides. When there is more than the model can take at once, it gets what fits your question, and older parts and sources are looked up again when needed. An assistant can also say what changed in a file and when, from a log the app keeps.
- **It reads PDFs too.** Papers, reports and manuals among the results are read like web pages. Of a long one it takes the opening and the pages that fit the question, with their tables, and the link in the answer can open the PDF at the right page. Scanned PDFs on the web are left out, as reading them takes too long for a search; attach one from Drive instead. PDFs are taken apart on your own server.
- **It knows what day it is.** Every request carries the date and time, and results come with the day they were published when the search service knows it. The assistant is told to look up newer things rather than say they do not exist. A small model may still get this wrong now and then.
- **Videos and photos come with the answer when they help.** For something you want to do yourself ("how to paint a wall"), the best video stands above the written steps, with up to three more below. YouTube and Vimeo videos play right in the page; others open on their own site. Until you press play, your browser contacts no video site: the preview pictures come through your GleamSuite server. Once a video plays, its site sees your address and that of your GleamSuite. Which videos turn up depends on the video engines switched on in your SearXNG.
- **Places come on a map.** Ask where something is, what is near somewhere ("Italian restaurants in Utrecht") or how to get there, and the answer has a map with numbered pins, addresses and distances, and the route by car, bike or on foot with its directions. It needs no account and costs nothing: places come from [Nominatim](https://nominatim.org), routes from [Valhalla](https://valhalla.github.io/valhalla/) and the map from [OpenFreeMap](https://openfreemap.org), all on [OpenStreetMap](https://www.openstreetmap.org/copyright) data. These public services are meant for modest use, so GleamSuite asks for at most one place and one route a second and keeps answers for a while. About a hundred kinds of places are known, from pharmacies to climbing halls; what the map has no nearby match for, it says so instead of showing something far away. There is no live traffic, public transport, opening hours or reviews.
- **Where you are stays yours.** For "near me" the page asks first: share your location, type a town, or neither. The services are contacted by your GleamSuite server and never by your browser, a search near you sends only a position rounded to about a kilometre, and only a route sends the exact starting point. A town or address goes out as you typed it. Your position is not saved with answers. Browsers share a location only over `https` or on `localhost`; without that you can still type a town. An admin can switch maps off in **Settings > AI**.
- **Files and folders can be attached** to a question. The files taken from a folder are listed under it, and each can be removed on its own.
- **Go on from any answer in a new topic,** with all sources so far or only those of that answer. In the assistants of Drive, Docs, Sheets and Slides, **Earlier in this conversation** opens any question asked before. Looking back sends nothing to the AI service.

## Games, pages and tools

Ask **Re:Search** for a small program, and it runs beside the chat, on the phone over it: a game, a quiz, a calculator, a dashboard, an invitation, a chart worked out in Python. You never have to look at code.

- **Say what should be different,** and it changes. Every version stays, and you can go back to one.
- **A mistake goes back to the assistant by itself, once.** After that a bar says what is wrong, with **Fix it** beside it.
- **Eight to begin with** are on the start page, among them a snake game in 3D, a quiz and a dashboard. In the app they are under **Games, pages and tools** in a new chat.
- **Code** shows how it is written, and you can change it by hand. **Messages** shows what it prints.
- **Keep it or give it away.** Save it to Drive and share it with a link, with a password or an end date if you like, or download one `.html` file that opens in any browser. In Drive, a page or a Python program opens and runs, and **Change it in Re:Search** goes on with it.
- **Libraries are built in:** Tailwind CSS, three.js, Chart.js, D3, Matter.js and React. For Python there are NumPy, pandas, Matplotlib and SymPy. The first Python program takes some seconds longer, as the browser loads about 30 MB from your GleamSuite, once.
- **It is locked in.** A program runs only in your browser and never on the server. It cannot see your files or your account and has no way to the internet. It can still draw what it likes, so never type a password into one. How that works is in [docs/design/programs.md](docs/design/programs.md).
- **What does not work:** Python programs with windows, such as pygame, and with `input()`. Ask for a web page instead.

How good a program gets depends on the model. An admin can switch this off in **Settings > AI**.

## Drawings and clip art

Ask the assistant in Docs, Sheets or Slides for a picture and it draws one: "create a cat and a mouse and place this on the left side of the slide, underneath the title", "put a cheerful cupcake at the top right of the flyer", "draw a fruit basket next to the table". From Drive you can ask for a new file with a drawing in it.

- **You see it first.** The drawing is shown with the other proposed changes and is added when you apply them. Some AI services send a drawing piece by piece, and then you can watch it take shape; others send it whole at the end.
- **It can be changed.** "Make the cat orange" or "give the mouse some cheese" redraws the picture in place, at the same size. This works for drawings the assistant made and other SVG pictures, not for photos.
- **After that it is a picture like any other:** move it, resize it, delete it. Downloads to PowerPoint, Word and Excel include it.
- **No image service is needed.** The AI model writes the drawing itself as an SVG, a picture made of shapes, so it suits clip art, icons and simple scenes, not photos. How good it looks depends on the model.
- **Give a local model room.** Load it with a context of 32,000 tokens or more; with 8,000 it may run out before the drawing is finished.
- **Drawings are made safe.** Only shapes, colors and text are kept. Scripts, links and anything loaded from elsewhere are removed before a drawing is shown or saved.

## What the assistant can do in a file

What you do by hand in a document, spreadsheet or presentation, you can also ask for. Name the text, cell or slide, or select it and say "this". Every change is shown first, and **Undo** takes it back.

| In | For example |
| --- | --- |
| **Docs** | "make *due on Friday* bold", "turn the steps into a checklist", "move the Costs section above Planning", "add a row for Kim to the table", "link *our site* to example.com", "put a chart of this table below it" |
| **Sheets** | "add the average of column B to B26", "make a chart of the prices on a new tab", "move the chart to the Summary tab", "copy A1 to C10 to a tab called Backup", "fill the formula in D2 down to D40" |
| **Slides** | "move the picture to slide 4", "make all titles dark green", "put *Confidential* at the bottom of every slide", "swap the text and the drawing", "add a chart of @Budget and highlight the best month", "show it one step at a time" |

It cannot fetch photos, video or sound from elsewhere (YouTube videos in a document work from their address), write comments, download or print a file, or change the order of a spreadsheet's tabs. A small model may pick the wrong step more often; undo it and say it in other words.

## The assistant in Drive

**Assistant** in Drive opens the assistant for the folder you are looking at. Say what you need ("open the budget sheet", "put the spreadsheets in a folder called Finance", "which of these photos have cats? Move them into a folder called Cats").

- **Looking happens at once.** It can open a file, find files by what they say, and read documents, spreadsheets, presentations, PDFs and plain text files, with their comments and saved versions. Of a long PDF it reads the opening and the pages that fit your question, and it says which page something is on. A PDF can be up to 100 MB. It can look at pictures (JPG, PNG, GIF, WebP and others) and say what each one shows, if the AI model can see images: the connection test in **Settings > AI** shows whether it can. Office uploads cannot be read; it says so.
- **It reads scans.** A scanned PDF is pictures of pages. The AI model looks at each page and writes out what is on it, tables included, so it has to be a model that can see images. Reading starts when you attach the file or ask about it, takes some 15 to 60 seconds a page with a model on your own computer, and goes on when you close the tab. Its label shows how far it is, and you can have an answer from the pages read so far. Every page is read once and its text is kept with the file, up to 150 pages a file. A letter or digit can be wrong, rare names most of all, so check what matters against the page.
- **It sees photos you attach.** Attach a photo in Re:Search or in any assistant and ask what it shows, what something is, or for the text in it. Up to four photos go with one request, fewer when the model has little room, and they are sent again with each follow-up while they stay attached. The model has to be able to see images; if it cannot, you are told and the photo is not sent. How well it recognises things and reads small print depends on the model, so check part numbers and names yourself.
- **Changing is shown first.** Making folders, moving, copying, renaming, moving to the trash, writing a new document and adding to the end of a document, spreadsheet or presentation are proposed, previewed, and made only when you approve. A version of the file is saved before anything is added to it, named after what was added, such as *Before the assistant added “GPU options” (214 words)*. **Undo** takes a batch back, from the assistant right after or later from the task in the Tasks list. If a file was edited since, it says so and asks first.
- **It knows the templates.** "What can I make?" names what suits you, and "start me a sales deck with growing charts" makes one and puts your own numbers in.
- **It works inside files too.** "In the budget sheet, put a chart of the prices on a new tab" is handed to that file's own assistant, which shows its changes before it makes them.
- It cannot delete anything for good or change sharing.

Close the panel and a small pill in the corner shows what the assistant is doing while you move between screens. Reloading the page or closing the tab stops it, unless an admin has switched on **Let the server do the assistant's work** in **Settings > AI**: then it goes on, in Drive, Re:Search, documents, spreadsheets and presentations, and the answer or the proposed changes are there when you come back.

## The anonymizer

If the AI service you use is on the internet, the anonymizer keeps names and numbers out of what it gets. It is on by itself then, and off with a model on your own network.

- **You look, then it goes.** Attach a file and its text opens. Phone numbers, email addresses and account numbers are hidden already, likely names are asked about, and you highlight the rest with your finger or the mouse and say what it is: a person, a place, an amount. Until you have looked through a file, your server does not send its text.
- **Labels instead of black bars.** The AI reads "[Person 1] rents from [Company 1]", so it can still work with the text. You see the real names, in your files and in answers. A line above each answer says that the AI did not.
- **Hidden once, hidden everywhere.** Your list counts for every file, chat and request. It belongs to you alone. In Drive, the shield beside a file shows whether you have looked through it, and adds or removes the anonymizer.
- **Scans and photos are read at home first.** While it is on, only an AI model on your own network looks at them. It writes out what is in them and suggests what to hide, you check that text, and the AI service on the internet gets the text with labels, never the picture. Add a model that can see pictures in **Settings > AI**, under "More models to choose from"; it does not have to be the one you chat with. Without one, scans and photos stay on your server.

It hides what you hid and the patterns it knows. It cannot tell who may be recognised from the rest, such as "the only dentist in the village". For your most sensitive files, use a model on your own network. How it works is in [docs/design/anonymizer.md](docs/design/anonymizer.md).

## On your phone (preview)

GleamSuite can be an app on an iPhone or Android phone: chats with the assistant, Re:Search, Drive and your files, with room to read. An admin switches it on in **Settings > Phone app**. Scan the code there with the phone, sign in, and add it to the home screen; the page says how.

- **It comes from your server, not from an app store.** The phone has to reach the server at the same address, over Tailscale or another private network for example, and the address must be `https://` for it to install properly.
- **Answers go on while the phone is away.** The server does the work, and several chats can be at work at once. In the app, a banner says when another chat is done or needs you.
- **Changes to files wait for you**, with an Undo afterwards. Work inside a document, spreadsheet or presentation goes on without you too.
- **Notifications when it is closed.** The app offers them during a longer answer, or switch them on in its Settings > Notifications. They say no more than "Your answer is ready", unless you choose for that phone to show what it is about. There is nothing to set up. They pass through Apple's or Google's push service, encrypted so that only your phone can read them. On an iPhone, add the app to the home screen first (iOS 16.4 or later).
- **Face ID, Touch ID, or your phone's fingerprint or face unlock.** Switch it on in the app under Settings > Face ID and lock. The server itself keeps the lock: after the time you choose it gives that phone nothing until you unlock. Your password always works too.
- **Lost the phone?** Sign it out from any other device, under Settings > Signing in.
- **Sign in without typing your password on the phone.** Settings > Phone app on your computer makes a code that works once: scan it, then agree on the computer.
- **Documents, spreadsheets and presentations open in the app.** Read them in comfort, tap a paragraph, a cell or the words on a slide to change them, and ask the assistant for everything else. Others see your changes at once, and Undo takes back your last one, also the assistant's. **Open full editor**, behind the three dots, has all the tools.
- **No chat or file is stored on the phone.** It keeps the app's own code, so that it opens quickly, and nothing is shown without a connection. The one exception: if the connection goes while you change a file, a copy of that file waits on the phone until your changes are sent, and is then deleted.
- **Speak instead of typing**, with [Ramble](#dictation) too, when a speech service is connected.

Face ID and other passkeys belong to one address. `PUBLIC_WEB_URL` must be exactly the `https://` address you open, with a name and not an IP address. If it is not, the app says so, and the lock opens with your password instead. Changing the name later means making new passkeys.

## The assistant and your privacy

Whatever the assistant works with is sent to the AI service set in **Settings > AI**: the file you have open, files you attach, and files and pictures it reads in Drive. That is only private if you run the model yourself (LM Studio, Ollama or another service on your own machines). With any other provider, assume what the assistant reads is in someone else's hands. With no AI service set, nothing is sent anywhere.

With a service outside your network, three things are different:

- **[The anonymizer](#the-anonymizer) is on by itself.** What you hide goes out as a label, and a file goes only after you have looked through it.
- **It knows only what you add.** It gets neither the text nor the names of what is in your Drive. To let it see a file or a folder, type @ and the name, or use the plus. With a folder go the names of what is in it.
- **It asks before it opens a file deeper in a folder you added.** You see which one, and choose **Allow** or **Don't allow**. No answer counts as no. A yes is for this conversation, and looking through a file the AI asked for counts as one.

The conversation itself goes along with each question, so when you change from a model at home to one outside, the earlier answers go there too.

A model you reach over Tailscale counts as outside your network, because GleamSuite cannot tell whose machine is at the other end.

An admin can turn on **Keep other files on this network** in **Settings > AI**. Attaching files, reading files and their comments and versions, and looking at pictures in Drive then only work while the AI service is on this machine or the local network. The file you have open is still sent when you ask its assistant.

## Opening Office, PDF and Markdown files

Uploaded files stay as they are. To work on one, open its menu in Drive and choose **Open as document**, **Open as spreadsheet** or **Open as presentation**: a new GleamSuite file is made from it, next to the upload.

| Upload | Opens as | What carries over |
|---|---|---|
| `.docx` | Document | Text, headings, lists, tables, pictures, charts with their numbers. It says what could not be carried over. |
| `.pdf` | Document | Text only |
| `.md`, `.txt` | Document | Headings, lists, tables, links, emphasis |
| `.xlsx` | Spreadsheet | Values, formulas, sheets, fonts and number formats, merged cells, borders, highlight rules, charts, pictures, page setup. It says what could not be carried over. |
| `.csv` | Spreadsheet | Values |
| `.pptx` | Presentation | Text with its formatting, lists and links, titles, tables, charts with their numbers and how they come in, shapes, lines and what they connect, pictures, plain backgrounds, speaker notes, fades and slide-ins. Theme colours come over as plain colours. SmartArt, other animations and newer kinds of charts such as waterfalls are left out; a shape without a counterpart becomes a rectangle, or is left out when it holds no text. |

Markdown files also open in their own editor (plain text with a live preview); saving adds a version to the file. A Document can be downloaded as Markdown from its File menu.

### Old Office formats and Download as PDF

`.doc`, `.xls`, `.ppt`, `.odt`, `.ods`, `.odp` and `.rtf` need an optional converter service (LibreOffice in its own container, about 1.7 GB). The same service adds **Download as PDF** to the File menus of Docs, Sheets and Slides; without it they offer the browser's Print or save as PDF. It is off by default. To switch it on, add `CONVERT_URL=http://converter:8080` to `.env` and run:

```bash
docker compose --profile convert up -d --build
```

### Dictation

With a speech service connected, a microphone appears in Docs, Slides and Sheets, in the assistant's boxes, in Drive's search and in the app on your phone. Click it and speak: a light runs round the box, your voice is written into the line as a wave, and the words rise out of it as they are understood. Click it again to finish. **Ramble** slides out of the microphone while it is on. It has the assistant sum up what you said once you finish; on a computer, one Undo brings back your exact words. Under **Settings → Appearance → Voice** you choose between waves and bars.

The optional speech service (its own container, about 470 MB) does this on your own machine with [Whisper](https://github.com/ggml-org/whisper.cpp), in about a hundred languages, which it recognises by itself. Nothing that is said leaves the machine, and recordings are not kept. One service is enough for everyone who uses the install; nobody has to install anything on their own computer or phone. It is off by default. To switch it on, add `STT_BASE_URL=http://speech:8080` to `.env` and run:

```bash
docker compose --profile speech up -d --build
```

With the ready-made images, remove the `#` from the `speech` service at the bottom of `docker-compose.images.yml` and fill in `STT_BASE_URL` as described there. To run it together with the converter, name both: `--profile convert --profile speech`.

- **The address must be `https://` or `localhost`.** Browsers do not allow the microphone on plain `http://` addresses.
- **Speed depends on the processor.** Four cores of an Apple M1 take one to three seconds for a sentence, so words appear while you speak. On a slower machine they appear a sentence at a time, at each pause. The service takes about 400 MB of memory and uses up to 8 processor cores while it reads; `SPEECH_THREADS` sets another number.
- **Something faster:** the service uses the processor only. To use a graphics card, or a Mac's, run a Whisper server of your own that answers OpenAI's `/v1/audio/transcriptions`, and put its address in `STT_BASE_URL`.

## Addons

An addon adds something that not everyone needs. Every addon is off until an admin switches it on in **Settings > Addons** and chooses who may use it. Nobody else sees a difference. [The list of addons](addons/README.md) says what each can and cannot do.

| Addon | What it does |
| --- | --- |
| [Sys:Admin](addons/sys-admin/README.md) | Ask about your Linux servers. It looks at logs, services, disks and containers over SSH, explains what it finds, makes a spreadsheet with charts, and runs commands once you say yes to exactly that command. It can also check a server on a schedule and tell you when something is wrong. |
| [Music](addons/music/README.md) | Play your own music from a folder on your server, on your phone and your computer, with a library, covers and playlists. It only reads the folder. |

An addon runs in a container of its own. Its README says how to set it up. For Sys:Admin, for example, add `SYSADMIN_URL=http://sysadmin:8080` and a long random `SYSADMIN_SECRET` to `.env`, and run:

```bash
docker compose --profile sysadmin up -d --build
```

## Backing up

Everything lives in two places: the database (all Docs, Sheets and Slides content, names, folders, sharing, accounts) and the file volume (uploads and pictures). One command saves both, plus your `.env` and the servers of Sys:Admin if you use it, while the app keeps running:

```bash
./scripts/backup.sh                 # writes to ./backups/<date-time>/
./scripts/backup.sh /mnt/nas/gleam  # or to a folder of your choice
```

Run it nightly from cron and copy the folder off the machine. To restore, also on a new machine:

```bash
./scripts/restore.sh backups/2026-12-18_101500
```

Restoring replaces everything in the install and asks before it does. Keep backups private: they hold every document and the secret key. Files kept in S3-compatible storage are not included; back those up with your storage provider's tools.

People can also download everything they have as one zip from Drive: **Download all** in My Drive, or **Download folder** inside a folder. Uploads go in as they are; documents, spreadsheets and presentations go in as Word, Excel and PowerPoint files. Formulas are kept, and are worked out again when the file is opened.

## Local development

Requires Node.js 22 or newer. No Docker or database needed: without `DATABASE_URL` the API uses an embedded Postgres (PGlite) and stores files on disk under `apps/api/.data`.

```bash
npm install
npm run dev          # API on :4000, web on :3000
```

Other scripts:

```bash
npm test             # unit and API integration tests (vitest)
npm run typecheck
npm run lint
npm run build
```

To develop against real Postgres and Redis, start them with `docker compose -f infra/docker-compose.dev.yml up -d` and fill in the matching values from `.env.example`.

## Configuration

Copy `.env.example` to `.env`. Everything has a development default.

| Variable | Purpose |
| --- | --- |
| `APP_SECRET` | Signs sessions and collaboration tickets, encrypts stored AI keys. **Required in production.** |
| `DATABASE_URL` | Postgres connection string. Empty = embedded PGlite in `DATA_DIR`. |
| `REDIS_URL` | Needed only with more than one API replica. |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | S3-compatible storage (AWS S3, R2, Garage). Empty = local disk. |
| `PUBLIC_WEB_URL`, `PUBLIC_WS_URL` | Public addresses as browsers see them. Passkeys, and with them Face ID, only work at the address in `PUBLIC_WEB_URL`. When `PUBLIC_WS_URL` says `localhost` and someone opens GleamSuite by another name (a network address, a Tailscale name), live editing uses that name with the same port. When the address in `PUBLIC_WS_URL` does not answer within a few seconds, files open over `/ws` at the address of the page itself. |
| `TRUSTED_PROXIES` | How many proxies people come through before they reach GleamSuite, 1 by default. Say 2 with a CDN in front of your own proxy. The limits on sign-in tries go by the address it leads to. |
| `API_INTERNAL_URL` | How the web server reaches the API. |
| `DEFAULT_QUOTA_BYTES` | Storage quota for new accounts (admins can change it per user). |
| `POSTGRES_HOST`, `POSTGRES_PASSWORD` | Instead of `DATABASE_URL`: the database host and password as separate values (also `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PORT`) |
| `ALLOW_SIGNUP` | `true` lets anyone who can reach the address create an account. Off by default: after the first account, admins add people under Settings > People, where this can also be switched. |
| `SETUP_CODE` | Optional. When set, creating the first (admin) account asks for this code. |
| `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`, `AI_BASE_URL` | Optional AI provider; see below. |
| `STT_BASE_URL`, `STT_MODEL`, `STT_API_KEY` | Optional [dictation](#dictation). Set `STT_BASE_URL` to `http://speech:8080` for the speech service that comes with GleamSuite, or to another OpenAI-compatible speech-to-text service (`/v1/audio/transcriptions`) with its model and key. Empty hides the microphone. |
| `SPEECH_THREADS` | How many processor cores the speech service uses. Empty = as many as there are, up to 8. |
| `SYSADMIN_URL`, `SYSADMIN_SECRET` | Optional [Sys:Admin addon](addons/sys-admin/README.md): `http://sysadmin:8080`, and a long random text that encrypts the servers' keys. Keep it the same. |
| `MUSIC_URL`, `MUSIC_SECRET`, `MUSIC_FOLDER`, `MUSIC_GROUP` | Optional [Music addon](addons/music/README.md): `http://music:8080`, a long random text, the folder with your music, and the number of the group that may read it. |
| `SMTP_URL`, `MAIL_FROM` | Optional outgoing mail, for example `smtp://user:pass@smtp.example.com:587`. Can also be set by an admin in Settings > Mail. Used for share notices, password reset links and emailing a file. |
| `MAP_PLACES_URL`, `MAP_ROUTES_URL`, `MAP_TILES_URL` | Other servers for [maps in searches](#my-search), such as your own: Nominatim for places, Valhalla for routes, OpenFreeMap for the map. Empty = the free public ones. |
| `CONVERT_URL` | Optional converter for old Office formats and Download as PDF. Set to `http://converter:8080` and start it with `docker compose --profile convert up -d --build`. |
| `AI_MAX_REQUEST_SECONDS` | Longest one AI request may run before it is stopped. Default `600`; `0` removes the limit. |

### AI providers

Set a provider in **Settings > AI** (admins) or through the environment. Settings saved in the UI take precedence. Under **More models to choose from**, an admin can offer up to 20 others beside it, such as a hosted model and one at home. Each person picks one in the options of a message box.

| `AI_PROVIDER` | Notes |
| --- | --- |
| `anthropic` | `AI_API_KEY` required. `AI_MODEL` defaults to `claude-opus-5-5`. |
| `openai` | `AI_API_KEY` and `AI_MODEL` required. |
| `ollama` | `AI_MODEL` required. `AI_BASE_URL` defaults to `http://localhost:11434/v1` (from Docker use `http://host.docker.internal:11434/v1`). |
| `custom` | Any OpenAI-compatible endpoint (LM Studio, vLLM, LiteLLM, OpenRouter). `AI_BASE_URL` and `AI_MODEL` required. |

To add a provider, implement the `AIProvider` interface in [`packages/core/src/ai`](packages/core/src/ai/index.ts) and register it in `createProvider`.

## Kubernetes

A Helm chart lives in [`infra/helm/gleamsuite`](infra/helm/gleamsuite). It deploys the API and web app; bring your own Postgres, Redis and S3-compatible storage.

```bash
docker build -f apps/api/Dockerfile -t registry.example.com/gleamsuite-api:0.9.12 .
docker build -f apps/web/Dockerfile -t registry.example.com/gleamsuite-web:0.9.12 .
docker push registry.example.com/gleamsuite-api:0.9.12
docker push registry.example.com/gleamsuite-web:0.9.12

helm install suite infra/helm/gleamsuite \
  --set image.api=registry.example.com/gleamsuite-api \
  --set image.web=registry.example.com/gleamsuite-web \
  --set image.tag=0.9.12 \
  --set host=suite.example.com \
  --set secrets.APP_SECRET="$(openssl rand -hex 32)" \
  --set secrets.DATABASE_URL=postgres://user:pass@postgres:5432/gleamsuite \
  --set secrets.REDIS_URL=redis://redis:6379 \
  --set secrets.S3_ENDPOINT=https://s3.example.com \
  --set secrets.S3_ACCESS_KEY=... --set secrets.S3_SECRET_KEY=...
```

Pushing a `v*` tag builds and publishes the images to GHCR, for Intel/AMD and ARM (see `.github/workflows/release.yml`).

## Architecture

```
apps/
  web/     Next.js (App Router, React 19, Tailwind). Server-rendered shell, lazy-loaded editors.
  api/     Fastify service: REST API, WebSocket sync, storage, AI proxy.
packages/
  core/    Shared types, document schemas, CRDT sync engine, formula engine, AI abstraction.
  ui/      Component library (buttons, dialogs, menus, virtual list, WorkspaceLogo).
addons/
  sys-admin/  Optional container that looks at servers over SSH.
  music/      Optional container that plays music from a folder.
infra/     Helm chart and a dev-only Compose file. The main docker-compose.yml is at the root.
```

How the pieces fit:

- **One origin for browsers.** The web app proxies `/api/*` to the API, so cookies need no CORS setup. Only the collaboration WebSocket connects to the API directly, authorised by a short-lived signed ticket.
- **Documents are Yjs CRDTs.** Each open file is a room on the API ([`packages/core/src/sync`](packages/core/src/sync/index.ts)) that speaks the standard y-websocket protocol, persists to Postgres with a short debounce, extracts text for search, and snapshots versions. With `REDIS_URL` set, updates fan out between API replicas.
- **Permissions are enforced on the server.** Viewers and commenters get a read-only socket: their document updates are dropped by the API, not merely hidden in the UI.
- **Speed.** The Drive listing streams from the server inside Suspense; long lists and the spreadsheet grid are virtualized; formulas recalculate incrementally in a Web Worker; editors and import/export libraries are loaded on demand; uploaded logos are served with immutable cache headers.

## What is and is not here

Honest scope, so you know what you are getting:

- **Docs suggestion mode** tracks text insertions and deletions. Structural changes (new paragraphs, lists, tables, formatting) are applied directly.
- **PDF import** brings in text only. **PDF export** uses the browser's print dialog unless the optional converter is on.
- **Docs headers, footers and page numbers** show once on screen (a document is one long page). In print they repeat on every page in Chrome and Edge; other browsers print them once. Word files always carry them.
- **Sheets**: the fill handle drags down and right only and does not continue date series, rows that contain a merged cell cannot be sorted until it is unmerged, and deleting a tab cannot be undone. Printing a sheet leaves out charts and pictures. A typed `3/9/2026` is read month first unless the spreadsheet's date format (Format → Numbers, currency and dates) is a day-first one; `2026-03-09` is always safe. Thousands and decimal separators follow each reader's browser language unless the spreadsheet sets a number style there; with the decimal-comma style a typed `12,50` is a number, while formulas keep the decimal point and comma separators (`=SUM(A1,1.5)`). Month names are English.
- **Docs charts** are real charts in a Word file, with numbers that can be changed there. Word has no average or goal line for sideways bars; you are told so before the download. Copied out as Markdown, a chart becomes a table of its numbers.
- **Slides**: charts in a PowerPoint file are real ones that can be edited there, and they grow or come in step by step as here. They cannot do both that and fly from one slide to the next, so GleamSuite asks which you want when a deck has such charts. PowerPoint has no average or goal line for sideways bars; you are told so before the download. Collaborators see a moved element when the drag ends, not during it. A label beside a line in a diagram is a text box of its own and does not move with the line. In PowerPoint files, titles and footers are ordinary text boxes.
- **Comment emails** go to people who are mentioned or who took part in a thread, and only when outgoing mail is set up.
- **Auth** is email and password. There is no SSO, two-step verification or email verification.
- **Sharing by email** requires the other person to have an account; use a share link otherwise.
- **Video** is served without HTTP range requests, so very large media seeks poorly. Embedded media is capped at 50 MB.
- **Not yet load-tested.** The design (CRDT rooms, Redis fan-out, stateless web tier) is meant to scale horizontally, but nobody has measured it at scale.
- **The Helm chart** has not been run end to end yet. Try it in a test environment first. The Compose setup and the Docker images are in daily use, on a Mac and on TrueNAS.

## Contributing

1. Fork and clone, then `npm install && npm run dev`.
2. Create a branch, make your change, and add or update tests (`packages/core/test`, `apps/api/test`).
3. Run `npm run lint && npm run typecheck && npm test`.
4. Open a pull request describing what changed and why.

Good first areas: more spreadsheet functions, structural suggestions in Docs, SSO.

## Reporting bugs

Open a GitHub issue and say what you did, what you expected and what happened, with the version from the bottom of Settings. A file that shows the problem helps most, if it holds nothing private. This is a spare-time project: reports are read and fixes come when they can, with no promised response time.

## Security

**Where this stands.** The code has had one security review, by its author, and no outside audit. Problems that review found were fixed; others will exist. Until it has had more eyes on it:

- Run it on a network you control, or behind a VPN (Tailscale, WireGuard), not on a public address.
- If it must be reachable from the internet, put it behind HTTPS, keep sign-up closed, set `SETUP_CODE` before the first start, and keep it updated.
- Back up before every update.

Please report vulnerabilities privately through GitHub security advisories rather than public issues.

What an installer should know:

- **The first account is the admin.** Create it right after installing. If the address is reachable by others before you do, set `SETUP_CODE` in `.env`: the first sign-up then asks for it.
- **After that, sign-up is closed.** Admins add people under Settings > People, with a password to pass on or, when outgoing mail is set up, a link by email. The same page can open sign-up to everyone.
- **Use HTTPS on a network.** With a plain `http://` address, sign-in cookies travel unprotected. The API prints a warning at start-up when `PUBLIC_WEB_URL` is not HTTPS.
- **Set both secrets.** `APP_SECRET` and `POSTGRES_PASSWORD` are required; `./scripts/install.sh` generates them. An install made by hand before the database password became required used `gleam`: put `POSTGRES_PASSWORD=gleam` in `.env` to keep it running, then change it.
- **You can sign in with a passkey** instead of a password, and see and end every sign-in, under Settings > Signing in.
- **Removing access takes effect within a minute**, also for a document someone already has open.
- **Uploads never run as part of the site.** Files open inside a sandbox or download; HTML pages run cut off from the account and the internet.
- **So do programs that the assistant writes.** They run in the browser only, and [tests try to break out](docs/design/programs.md) in the engines of Chrome, Firefox and Safari.
- **A folder's owner owns what others put in it.** Whoever shares a folder can open, move and delete the files other people create inside it.
- **The optional converter is isolated.** It opens files from anyone, so it has no route to the database or the internet.
- **So is the optional speech service.** It hears what people say, so it has no route to the database or the internet either, keeps no recordings and never logs what was said.
- **The optional Sys:Admin addon holds keys to your servers.** They are encrypted, and it has no route to the database. Whoever has both its volume and `SYSADMIN_SECRET` can sign in to those servers, so keep backups of the two private.
- **The optional Music addon only reads.** Your folder is connected read only, and it has no route to the database or the internet. When the app is locked, a device still gets the songs that were in its queue, so that music goes on in a pocket, and nothing else.

## Supporting GleamSuite

GleamSuite is built and kept going by one person in their spare time. If it's useful to you, you can
[buy me a coffee](https://buymeacoffee.com/syirrus), once or every month. A star on GitHub helps too.

### Supporters

Monthly supporters who'd like to be listed, in the order they joined. Thank you.

<!-- Add names below, one per line, only with the supporter's OK: - Name (optionally a link) -->

*Be the first.*

## License

[MIT](LICENSE)
