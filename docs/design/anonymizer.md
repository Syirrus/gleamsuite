# The anonymizer

**Status: built for documents, spreadsheets, presentations, PDFs, plain text, typed messages, and for scans and photos, which go along as text. Office files, folders and black bars on a picture follow.**

Not everyone can run a model of their own. With an AI service on the internet, the anonymizer keeps the names and numbers that must not leave GleamSuite out of what is sent. The service gets labels instead, such as `[Person 1]`. You see the real names, in the answer as well.

## What people see

- **Options**, a button in every message box, on the phone and on the web. On the phone it is a sheet that is pulled down to close it, on the web a panel that slides up over the box. It shows the model in use (and lets you choose another), the anonymizer, and the other choices for a message.
- **A shield** in the box while the anonymizer is on, with how many words are hidden.
- **Look at a file once.** Attach a file and its text opens. What is surely private (phone numbers, email addresses, account numbers) is already hidden. Likely names are marked, and you decide on each. So is a number you once took off the list, in every file that is new. Anything else you mark with a finger or the mouse, because only you know that "the harbour project" gives someone away.
- **Remembered everywhere.** What you hid once is hidden in every file, chat and request from then on. Take it off the list in the options panel.
- **Scans and photos are read at home.** A model on your own network that can see pictures writes out what is in them, and suggests what may be private. You look through that text like any other. The AI service gets the text with its labels, never the picture. A photo becomes what stands in it and a sentence on what it shows, so "what does this letter say?" works and "which shade of blue is this?" does not.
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

## Names of files, and files you did not attach

These two rules hold for every AI service outside the network, whether the anonymizer is on or not.

- **No list by itself.** Drive's assistant, chats and Re:Search get no names. The model has a tool for the list (`list_items`), and item numbers it made up before it saw the list are refused. The server refuses a request that brings the list along from a page of an older version.
- **A question before a file is opened.** The loop (`askToOpen` in `packages/core/src/agent/loop.ts`) asks once per step, for all files the step wants to look into: their text, details, comments, versions or pictures. Attached files, those in an attached folder and those allowed before in the conversation are not asked about. Neither is a file the anonymizer holds back, because nothing of it goes. A no lasts for the request, a yes for the conversation.
- **What was kept.** The text of files that were read is kept with a conversation, and passages of it go along with later questions. `research_sources.given` says whether the person attached the file or allowed it. Without that, its text does not go outside.

Two things still go without a question: the names of files that contain a word the model searches for, and the earlier answers of the conversation. Changes to files, and work handed to a file's own assistant, always wait for the person's approval.

## What it cannot do

It hides the words you hid and the patterns it knows. It does not understand who can be recognised from the rest of the text: "the only dentist in the village" says it without a name. That is why you look at each file, and why the screen asks for what only you can know. For the most sensitive files, use a model on your own network.

A few things it does not cover:

- **Your voice.** Dictation sends the recording to the speech service. The one that comes with GleamSuite runs on your own machine. With a service outside your network, the recording goes there as it was spoken, and the options panel says so.
- **Other ways to say it.** It knows a hidden name in capitals, without accents, with "ae" for "ä", in a file name, partly in bold, over two lines or cut short. It does not know a nickname, a translation of the name or a misspelling. Hide those as well.
- **Results of formulas nobody can foresee.** You see what a formula gives when you look through the spreadsheet. What it gives later, after other cells changed, is only searched for hidden words and for what looks private.

## How it works

| Part | Where |
| --- | --- |
| Finding, labels, replacing and putting back | `packages/core/src/anonymizer.ts`, used by the server and by the screens |
| The gate, what was looked at, the list | `apps/api/src/shield.ts` |
| Addresses for the app | `apps/api/src/routes/anonymizer.ts` |
| Choosing among models | `apps/api/src/aiConfig.ts`; the admin's list is in `components/settings/OtherModels.tsx` |
| Options in a message box | `components/editor/Options.tsx`, a sheet on the phone and a panel over the box on the web |
| The screen to look through a file | `components/editor/Review.tsx`; `lib/review.ts` opens it before a request goes |
| Shields, "What the AI sees", the way back to a file that was left out | `components/editor/Shielded.tsx` |
| Reading scans and photos | `apps/api/src/scans.ts` (one page at a time), `eyesHere` and `nameFinder` in `apps/api/src/routes/ai.ts`; the prompts are in `packages/core/src/scans.ts` |
| Tables | `hidden_words` (your list), `file_checks` (which files you looked at) and `scan_pages` (what was read on a page, and what may be private on it) |

**What counts as the same word.** `Cover` in `anonymizer.ts` searches a text three times: as it is, without what may stand inside a word (Markdown and HTML marks, line breaks as JSON writes them, invisible characters), and with joined words taken apart. It also takes the beginning of a hidden word before "…". Numbers match without their spaces, zeros in front and country code; dates and amounts in the other ways of writing them; a street without its town. In what you type, a name also counts without its capital ("whats the rent of keller"), unless it is an everyday word such as "baker" or "may" (`everyday-words.ts`). In a file it needs the capital, as the screen shows.

**Labels.** `[Person 1]` is a whole name, `[Person 1a]` and `[Person 1b]` its parts. A different way of writing it, such as in capitals or over two lines, gets a number of its own, `[Person 1.1]`, so that it comes back the same. An address of a page that holds a hidden name becomes `[Link 1]` as a whole. Numbers are never given to another word.

**The gate** wraps the provider in `routes/ai.ts`. On the way out it goes through the instructions, the messages, the results of tools and the earlier answers. On the way in it goes through the text as it streams, the thinking, and what the model hands to its tools. It holds back a `[` until it is clear whether a label follows, so half a label never shows. Pictures are taken out: names on them cannot be covered yet.

**Which files count as looked at.** `file_checks` holds a fingerprint (SHA-256) of the text you looked at, not the text itself, and the marked words you let stand, so that you are not asked about them again. It never leaves your server. If the text no longer matches, the file has to be looked at again. The one exception is the file you have open in an editor. It changes with every key you press, so there you are asked again only when a new likely name turns up. New phone numbers and the like are hidden without asking.

**Scans and photos.** While the anonymizer is on, only a model on this machine or the local network may look at a picture: the person's own choice if it is one, else everybody's, else any of the others in Settings › AI. Whether it sees is asked with a red square before the first page. Without one, scans and photos stay here. A photo is read as a scan of one page. After each page the same model lists the names, addresses and the like it finds in the text. What was begun with the anonymizer on is read on the own network to the end, also when it is switched off for something else meanwhile, or when somebody else had begun to read the same file with a model outside. What does not stand in the text is dropped, and the rest is only a suggestion: the person decides on each, and GleamSuite's own patterns are searched for as well.

The text is what is looked at and compared, so the rule stays the same: nothing goes that was not seen. Somebody who does not want to wait goes on with the pages so far. The reading stops then, also in the middle of a page, so that nothing is added to what they saw. The other pages can be read later, and make the file one that changed.

**Spreadsheets are shown as the assistant gets them.** A phone number typed into a cell as `0301234567` is a number there, and the assistant gets `301234567`. So the screen shows that too, and beside a formula what it gives now. The titles of charts, the lists cells are picked from and the descriptions of pictures are there as well.

**Earlier answers.** An answer that was written from files while the anonymizer was off may hold anything. Each answer remembers that (`open`), and so does every answer built on it. Once the anonymizer is on, those stay here and the assistant gets a note in their place; the activity says "Held back 2 earlier answers". In chats from before this existed, all answers that used files are held back. If the anonymizer comes on while the assistant is working, the request stops and asks to be sent again. A page that was open during an update and does not say how its earlier answers were written is asked to reload.

**Covered without asking.** Names in the results of tools, such as the owner of a file or a name in a file's name, are not on your list, but they are covered too. When one comes back in an answer, the answer remembers it (`loose`), so it is covered in the next request as well. The same goes for work that is handed from one file's assistant to another's.

**An address on the own network stays there.** Whether a model is on the own network is told by its address. If that address sends a request on to another machine, the request is not sent on, and the message names the other address.

**A file behind a request.** Bringing a translation up to date sends the changed paragraphs of the original. So the original has to be looked through too (`uses`).

**Held back while it is on:** files that were not looked at, scans and photos that no model on the own network can read, pictures as such, and earlier versions of a file. The assistant is told that something was held back, so it says so instead of guessing.

## Order of work

1. **Built.** **Documents, spreadsheets, presentations, PDFs with text, plain text, typed messages.** The options panel, choosing among models, and the screen to look through a file.
2. **Built.** **Scans and photos**, read by a model on your own network and sent as text.
3. **Office files, and folders:** "2 of 6 files are ready". Black bars on the picture itself, for a service that sees pictures.
4. **Files open in the editors** in full: marking words to hide in the editor itself.
