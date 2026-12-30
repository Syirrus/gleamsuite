# Programs in Re:Search

**Status: built, on a test branch.**

Ask for a game, a page, a tool or a calculation in Python, and it runs beside the chat. Nobody has to look at code. Whoever wants to, can read it, change it and run it again.

## What a program may do

A program is written by a model, and a model may have read a stranger's page before. So it is treated like a stranger's: it runs, and reaches nothing.

- **Nothing runs on the server.** Everything happens in the browser of the person who opens it.
- **It has an origin of its own.** The frame is `sandbox="allow-scripts"`, so the browser treats it as another website: no cookies, no storage of GleamSuite, no look at the page around it.
- **It has no network.** Its policy lets in only the libraries that GleamSuite serves itself, and lets nothing out.
- **It ends when it should.** Loops get a look at the clock, and Stop takes the frame off the page.
- **It says little to the page around it.** `heard()` in `RunFrame.tsx` takes text, a line number and one small picture, and drops everything else.

What stays possible: it can draw anything, also a form that looks like a sign-in. So it stands in a frame of its own with a name above it. It can also lead its own frame to the two video players that pages may show; the pane then closes it. A shared `.html` file that someone opens outside GleamSuite can follow a link, as any file can.

## The parts

| Part | Does | Place |
| --- | --- | --- |
| Reading answers | Finds programs and changes, works out the versions, says what goes along with a question | `packages/core/src/code.ts` |
| Building the page | Policy, libraries, loops, telling of errors, one file to share | `packages/core/src/code-run.ts` |
| Python | The worker it runs in, printed text, charts | `packages/core/src/code-python.ts` |
| The room | The page the frame opens, and its policy | `apps/web/kit/frame.html`, `apps/web/src/lib/frames.ts` |
| Libraries | Put together when the web app is built | `apps/web/kit/build.mjs`, `python.mjs` |
| The pane and the card | Result, code, messages, versions, saving | `apps/web/src/components/code/` |
| Starting points | Eight programs to begin with | `apps/web/kit/starts/` |

## The room

A frame written with `srcdoc` takes over the policy of the page around it. So the frame opens `/kit/frame.html`, which has a policy of its own as a header, and gets its page by a message from the window around it. It writes that in, and the page brings a second, stricter policy as its first line.

Browsers do not cover everything with their policies. Hints such as `<link rel="preconnect">` open a connection in Safari whatever the policy says, and no browser asks the policy about calls between browsers (WebRTC). That is why a script that comes before everything else (`packages/core/src/page-lock.ts`) makes sure that calls, links of this kind, frames and embedded objects never come into being, whichever way a page tries to add them. A link to a new window loses its target, because Safari connects before it finds that no window may open.

**No nonce in the policy.** A script that has one may load others from any address with `import()`.

**Errors name the right line.** Browsers hide the errors of scripts from another origin, each in its own way: Chrome and Safari tell them for a script that comes as a `data:` address, Firefox for one written into the page. So the room makes two mistakes first, looks at what it is told, and the page is built the way this browser needs.

## Pages opened from Drive

An uploaded `.html` file may come from anyone, so `lockPage()` puts the same script in front of it when the server hands it out. Its own scripts become `data:` addresses, and the policy lets none in that is written into the page. So nothing can stand inside a script that a browser reads as a tag after all. The page is read once from start to end, however it is made, so it cannot keep the server busy.

## Python

[Pyodide](https://pyodide.org) is Python made for browsers. It runs in a worker inside the same room, so a long calculation does not hold up the page, and Stop ends it.

The room loads nothing from outside, and Python is no exception. The worker asks for its files by name, the page around the frame reads them from `/kit/python` and hands them in. A name that is not one of a file there gets nothing.

NumPy, pandas, Matplotlib and SymPy are there. They come from the release of the same version while the image is built, and each is checked against the sum in the list that the npm package brings. The browser gets them from your GleamSuite and keeps them. The first start loads about 13 MB, charts with pandas about 30 MB.

There is no `input()`, no files, no internet, no windows, and so no pygame or tkinter. A game is written as a web page instead.

## Versions

Nothing is stored twice. The answers hold the programs and the changes to them, and `codeVersions()` works out every version from that. Only what a person changed by hand is kept beside the answer it followed. A model asked for a change gets the program as it is now, once, and answers with the lines that change.

A new program with a mistake goes back to the assistant once by itself. After that it asks.

## Breaking out, as a test

`apps/web/kit/escape.mts` opens real browsers and lets programs try to reach a server that notes every connection: over a hundred pages, beside the chat and opened from Drive, some of which must work and most of which must not get out. GitHub runs it in the engines of Chrome, Firefox and Safari whenever one of these files changes (`.github/workflows/room.yml`).

```bash
node apps/web/kit/build.mjs --python
node --import tsx apps/web/kit/escape.mts chromium
```

Found a way out? Add it there first, then close it.
