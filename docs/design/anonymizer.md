# The anonymizer

**Status: the first part is built (documents, spreadsheets, presentations, PDFs with text, plain text, typed messages). Photos, scans, Office files and folders follow.**

Not everyone can run a model of their own. With an AI service on the internet, the anonymizer keeps the names and numbers that must not leave GleamSuite out of what is sent. The service gets labels instead, such as `[Person 1]`. You see the real names, in the answer as well.

## What people see

- **Options**, a button in every message box, on the phone and on the web. The panel comes up in the place of the box, with the same motion as the counter. It shows the model in use (and lets you choose another), the anonymizer, and the other choices for a message.
- **A shield** in the box while the anonymizer is on, with how many words are hidden.
- **Look at a file once.** Attach a file and its text opens. What is surely private (phone numbers, email addresses, account numbers) is already hidden. Likely names are marked, and you decide on each. So is a number you once took off the list, in every file that is new. Anything else you mark with a finger or the mouse, because only you know that "the harbour project" gives someone away.
- **Remembered everywhere.** What you hid once is hidden in every file, chat and request from then on. Take it off the list in the options panel.
- **A file you looked at has a shield.** When it changes, the shield is empty again and you see what is new.
- **What the AI sees**, a button on an answer, shows the labels instead of the names.

## Rules

1. **On by itself where it matters.** On when the AI service is outside your network, off with a model of your own. Your own choice wins, until you change between a model inside and one outside.
2. **Nothing goes that you have not looked at.** While it is on, the text of a file goes only once you looked at it, as it is now. The server checks this, not the app: a mistake in a screen cannot send a file.
3. **One gate.** Everything for the AI service passes one place on the server, whoever asks: a chat, an editor, a task in the background, a summary, a file handed over from Drive. That place replaces the words on the way out and puts them back on the way in.
4. **Exactly back.** A label stands for the exact words it replaced, capitals and spaces included. So the assistant can still change "MARIA KELLER" in cell B2, and what it writes into your files has the real names.
5. **Labels stay labels on the web.** Hidden words are never put into a web search, a map lookup or the address of a page, also not when a web page tricks the model into asking for that.
6. **Yours alone.** The list belongs to your account. Other people who can open the file do not see it, and it is never written into the file.
7. **Deleted with the file.** That you looked at a file is forgotten with the file. The words on your list stay until you take them off, because other files may hold them too.

## What it cannot do

It hides the words you hid and the patterns it knows. It does not understand who can be recognised from the rest of the text: "the only dentist in the village" says it without a name. That is why you look at each file, and why the screen asks for what only you can know. For the most sensitive files, use a model on your own network.

## How it works

| Part | Where |
| --- | --- |
| Finding, labels, replacing and putting back | `packages/core/src/anonymizer.ts`, used by the server and by the screens |
| The gate, what was looked at, the list | `apps/api/src/shield.ts` |
| Addresses for the app | `apps/api/src/routes/anonymizer.ts` |
| Choosing among models | `apps/api/src/aiConfig.ts`; the admin's list is in `components/settings/OtherModels.tsx` |
| Options in a message box | `components/editor/Options.tsx`, in the place of the box like the counter |
| The screen to look through a file | `components/editor/Review.tsx`; `lib/review.ts` opens it before a request goes |
| Shields, "What the AI sees", the way back to a file that was left out | `components/editor/Shielded.tsx` |
| Tables | `hidden_words` (your list) and `file_checks` (which files you looked at) |

**Labels.** `[Person 1]` is a whole name, `[Person 1a]` and `[Person 1b]` its parts. A different way of writing it, such as in capitals or over two lines, gets a number of its own, `[Person 1.1]`, so that it comes back the same. An address of a page that holds a hidden name becomes `[Link 1]` as a whole. Numbers are never given to another word.

**The gate** wraps the provider in `routes/ai.ts`. On the way out it goes through the instructions, the messages, the results of tools and the earlier answers. On the way in it goes through the text as it streams, the thinking, and what the model hands to its tools. It holds back a `[` until it is clear whether a label follows, so half a label never shows. Pictures are taken out: they cannot be covered yet.

**Which files count as looked at.** `file_checks` holds a fingerprint (SHA-256) of the text you looked at, never the text itself. If the text no longer matches, the file has to be looked at again. The one exception is the file you have open in an editor. It changes with every key you press, so there you are asked again only when a new likely name turns up. New phone numbers and the like are hidden without asking.

**Held back while it is on:** files that were not looked at, photos and scans, earlier versions of a file, and what a picture shows. The assistant is told that something was held back, so it says so instead of guessing.

## Order of work

1. **Built.** **Documents, spreadsheets, presentations, PDFs with text, plain text, typed messages.** The options panel, choosing among models, and the screen to look through a file.
2. **Photos and scans** (read on this server or by a model on your network, then covered on the picture), Office files, and folders: "2 of 6 files are ready".
3. **Files open in the editors** in full: marking words to hide in the editor itself.
