# Plan: long conversations that keep working

Drawn up on 2026-12-24, at version 0.8.1. Built and tested the same day, all seven stages; released in 0.9.0.

**The goal.** Research something, ask follow-up questions, and turn the result into documents, sheets and slides, in one flow. The person never has to know what "context" is, and a weaker model must not spoil it.

**The main idea.** The app keeps everything. The model gets only what fits the question. Whatever can be done without the model is done without the model.

## What it should feel like

**Research.** You ask about the risks of a facelift. Gleam reads three PDFs and answers. Ten questions later you ask, "I have high blood pressure, does that change the risk?" Gleam finds the passages about blood pressure in those same PDFs, searches the web as well, and names the source of each fact. You say, "Make a report of this." The report opens, and its assistant can still look things up in the three PDFs.

**Slides.** You ask, "What did I change on the previous slide?" Gleam answers: "You changed the title from 'Q3 plan' to 'Q4 plan'." It is right even if you made that change by hand, moved the slide since, or use a small model.

## What the app keeps

| | What it holds | Who writes it | Can it be made up? |
| --- | --- | --- | --- |
| **Change log** | What changed, where, from what to what, kept or discarded, by the assistant or by hand | The app | No |
| **Sources** | The text of every web page and PDF read, with address and page numbers | The app | No |
| **Your words** | Every request, word for word | You | No |
| **Notes** | What was asked and decided, and where to find it | The model, checked and linked by the app | A note could be; the original goes with it |

### Change log, in all four places

| | How a change is recorded | How the place is found again |
| --- | --- | --- |
| Slides | "Slide 4, title: 'Q3 plan' → 'Q4 plan'" | By the slide's own tag, so it follows when slides move |
| Docs | "Under 'Risks', second paragraph: old words → new words" | By heading and wording; documents have no fixed tags |
| Sheets | "Budget tab, March, Travel (D7): 400 → 450" | By tab, plus the row and column names |
| Drive | "Moved 'Quotes' to 'Kitchen'" | By the file itself |

- **Changes by hand** are found by comparing the file with how it was at your last request. If someone else had the file open too, the log says "you or someone else".
- **Undo is noticed.** Before the log is used, the app checks whether each change is still in the file. Today the assistant is told a change is in the file even after you undid it.
- **The log belongs to the file**, not to one conversation. A new conversation in the same deck still knows what changed.

### Sources, and how they are compacted

Sources are never summarized. A summary of a medical paper is exactly where mistakes creep in. Instead, the model gets less and less of the original wording as room runs out:

1. **Plenty of room:** the full text that was read.
2. **Less room:** the passages that fit this question, plus the passages earlier answers were based on.
3. **Little room:** one line per source (title, address, what it was used for) and the two or three best passages.

The app still has the full text at every step, so a later question can bring any part back. Files from your Drive are not copied; they are read again when needed.

### Notes: a table of contents, not a replacement

A summary is risky when it takes the place of the original: one lost "not", and every later answer builds on the mistake. Since everything is saved, notes do not have to replace anything. They only say where to look.

| Note | Leads to |
| --- | --- |
| "Asked whether high blood pressure raises the risk" | Question 7 and its answer |
| "Decided to leave costs out of the report" | Question 9 |
| "Risk of bleeding, with figures" | PDF 2, page 4 |

- **One note per question and answer.** The app sends the model one exchange at a time and asks for a line or two. The app knows which exchange that was, so it makes the link itself, and the link cannot be wrong. It is also a small, easy job for a weaker model.
- **The original goes along.** When a note fits your question, the app gives the model the original it leads to, not just the note.
- **Each note is checked against its own original.** A number, name, quote, slide or cell that is not in it drops the note.
- **Without notes it still works.** The app then finds the originals by the words in them.
- Notes are written in the background, only when the conversation no longer fits whole. Anyone waiting for an answer goes first.
- Notes are never made from other notes, because each retelling adds mistakes.

#### A chain that only grows

Each time the conversation gets too long, one block is added. Earlier blocks are never rewritten.

```
Block 1: questions 1-8   ->  Block 2: questions 9-15  ->  Block 3: questions 16-24  ->  the last exchange, in full
   |  links to 3 PDFs          |  links to 2 pages          |  links to 1 PDF, 1 map
```

- **A block holds** its notes, their links, what changed in files, and the person's "Checked" or "Wrong" marks.
- **The newest block always goes along.** Older ones are searched with every question, and the lines that fit are added with their originals. So the question decides how far back the assistant goes.
- **The app does the searching back**, not the model, so it works with a weak one.
- **If something is deleted**, the chain says so in that place instead of closing the gap.
- **The person can walk the chain** in Research and see which originals were given to the model for any answer.

A wrong note can still lead to the wrong page. It can no longer pass for a fact without the original beside it.

## What the model gets with each question

If the whole conversation fits, it is sent whole and nothing is compacted. Otherwise, in this order:

1. Your question, and the rules and tools
2. The open file, or the part of it that matters
3. The last exchange, in full
4. Log lines about the place you mean first, then the newest
5. Source passages that fit the question
6. Your earlier requests, shortened if long
7. Notes, as a list of what else is there
8. Older answers, if there is still room

What is lowest on the list gives way first. When notes and log disagree, the model is told the log is right.

### How much room there is

The assistant's tools and rules take about 6,400 tokens in Drive, and a fifth is held back for the answer (16,000 at most).

| Model's size | Left for the file, sources and conversation |
| --- | --- |
| 8,000 | Nothing. Needs simple mode or a larger setting, as today |
| 16,000 | About 6,400 |
| 32,000 | About 19,200 |
| 100,000 (yours) | About 77,600 |

Three PDFs of 40 pages are very roughly 80,000 tokens. Even your model could not hold them whole, so picking passages matters for everyone.

## Made for weaker models

- The app puts the log and passages in front of the model. The model does not have to remember to look.
- Looking further back is offered as an extra tool, never needed for the basics.
- Everything works with notes switched off entirely.
- The model is never asked to judge its own work. The app does the checking.

## Safeguards against made-up answers

No app can rule this out completely. These work in layers, and none of them relies on the model being honest about itself.

| Safeguard | What it does | Who does it |
| --- | --- | --- |
| Exact wording | The model gets the source's own words, never a summary of a source | The app |
| Nothing found | When no kept source fits the question, the model is told so, and the person sees "Nothing in your sources about this" | The app |
| No source used | An answer given without any source is marked "Answered without sources" | The app |
| Figures and quotes | Each one is looked up in the sources. One that is missing gets "Not found in the sources" | The app |
| Change log | What was changed comes from the file, not from the model's memory | The app |
| Subjects kept apart | Sources and notes of one tab never reach another | The app |
| Link to the page | Every claim from a source links to it, with the page of a PDF, so it can be checked | The model, as today |

"Not found in the sources" says exactly that, not "wrong", because a figure may be worked out or converted.

**What still gets through:** a passage the model misunderstood, and a wrong statement without a figure or quote in it. For health, money or law, the person should open the source. The link is there for that.

**Compared with today:** the sources are thrown away after each answer, so a follow-up is answered from the earlier answer or from what the model believes. That is where making things up is most likely, and it is what this plan removes.

## The fact check: a tool for the person

The app cannot decide what is true, and neither can the model. The person can, if checking is quick. So the app does the searching and the person does the judging.

A button under every researched answer, **"Check the facts"**, opens the answer beside its sources. Clicking a sentence shows the passage it seems to come from, marked in the source, with the site, date and page.

| Mark | Meaning |
| --- | --- |
| Found | Its figures and quotes are in this passage |
| Read this yourself | A passage about the same thing was found, but the words differ |
| No source | Nothing in the sources matches. It may be the model's own knowledge, or made up |

- **What needs a look comes first**: "3 of 14 sentences need a look". Nobody checks a list of fourteen.
- **The person decides**: "Checked" or "Wrong". A sentence marked wrong is remembered, so the assistant is told not to repeat it, and can be asked to correct it.
- **It works in the report too.** A document made from research has the same button and shows what was checked.
- **No model is involved** in finding passages, so it works the same with a weak one.
- **"Found" never says "true".** A source can be wrong as well, so the site and date are always shown.

It also measures the later stages: the same test questions, checked the same way, before and after.

## Tabs in My Search: one subject, one tab

Research goes in many directions. Asking people to judge when to start a new conversation is the wrong question. "Which subject is this?" is one anybody can answer.

`[ Facelift risks ]  [ Heat pumps ]  [ + New ]`

- **No setup.** The first question opens a tab and names it. It can be renamed.
- **A tab holds** its conversation, its sources and the files made from it.
- **Nothing crosses over.** A question in one tab never gets sources or notes from another.
- **Going off in another direction:** "Open in a new tab" on any question, with a choice to bring the sources along. Useful for "recovery time" next to "risks".
- **Closing a tab loses nothing.** It stays in the Research folder and can be opened again.
- **"+ New" is always in sight** and replaces the small grey "New search".

The word "workspace" is already used in GleamSuite for the whole installation, so these are simply tabs.

A tab is one conversation for now. Folders of conversations, sharing and settings per tab are left out, to keep it simple.

### Hints

| Moment | What appears | Where |
| --- | --- | --- |
| The question is about something else | "New subject? **Open in a new tab**" | My Search |
| A report was saved | "Saved to Drive. **Start a new search**" | My Search |
| You come back a day or more later | "**Continue** or **start new**" | Files |
| Older parts are being left out | "This is a long conversation. **Start new**, your sources and changes are kept" | Everywhere |

- The question is always answered first. A hint never blocks, and once closed it stays away for that conversation.
- Docs, Sheets and Slides get no tabs: the file is the subject. "New conversation" gets words instead of only an icon, and the old one stays in Recent.
- The red "nearly full" goes away. A calm line replaces it: "Older messages summarized". Clicking it shows what the assistant is working from, and a wrong note can be deleted there.

## The Research folder in Drive

> Changed on 24 December 2026: My Search and Research became one entry, **Re:Search**. The topics are listed under the search box, with their sources beside the conversation. A question is Quick (a short answer, in no list, deleted after 7 days) or Research, and "Research this" turns the first into the second.

A permanent folder named "Research". Each subject is a folder inside it, saved as you go.

It has its own place in the side menu, right under My Search, and is not mixed in with the files in My Drive. Clicking a subject opens its page:

| On the page | What it does |
| --- | --- |
| **Continue** | Opens it again as a tab in My Search |
| **Check the facts** | Opens the fact check for all its answers |
| **Use it** | Start a document, sheet or deck from it |
| **Download** | One zip, like any folder: the conversation as a readable document, the PDFs, the texts of web pages, and a list of links |
| **Delete** | To the trash, after saying what goes |

```
Research
  Facelift risks
    Conversation             every question and answer, with the notes and their links
    Sources                  PDFs and web pages, with address and date
    Pictures, videos, maps
    Made from this           Facelift report (document), Risk table (sheet)
```

**The paper trail.** From a sentence in the report to the answer, to the passage, to the page of the PDF, each one a click away. The report links back to its research, and the research lists what was made from it.

### What is saved

| | Saved as |
| --- | --- |
| PDFs | The PDF itself, so it is still there when the website is not |
| Web pages | The text, address and date it was read. Not a copy of how the page looked |
| Photos | The small picture and the link |
| Videos | Title, picture and link. The video itself stays on its site |
| Maps | The places and the route, drawn again when opened. Never your own location |

### Rules of the folder

- "Research" itself cannot be deleted, renamed or moved.
- What is inside can be opened, read and deleted, but not changed. A trail that can be edited proves nothing.
- To work with something from it, make a copy elsewhere in Drive.
- Deleting one source keeps the conversation. Links to it then say "This source was deleted".
- It counts towards the person's storage, and shows how much space each subject takes.
- It stays out of Drive's recent files, since research can be private. Search finds it when asked to look in Research.

### Closing a tab

Everything is saved from the first answer on, so closing asks nothing: "Closed. Saved in Research", with a "Delete instead" button. A question at every close gets clicked away unread, and most people close the browser, not the tab.

### Using it again

- A "Research" menu in My Search opens a subject again as a tab.
- Typing @ lists the open tabs first, then older subjects, by name: "Make a deck from @Facelift risks". Names, not "tab 1", because numbers shift when a tab is closed.
- In Docs, Sheets and Slides, a subject can be attached like any folder: from the menu, or with @ and its name. "Write this slide from @Facelift risks" then works from those sources.
- "Use my facelift research" in plain words comes after that. It needs forgiving name matching, and has to ask when two subjects are alike.
- New files go where you say. The research only keeps a link to them.

### Privacy

- Other people cannot see it in the app. Whoever runs the server could read it in the database and its backups, as with documents.
- My Search says today that recent searches are "Kept in this browser only, and cleared when you sign out". That line has to change with this, and recent searches already in the browser are only moved over if the person agrees.
- The task list on the server keeps a finished task for up to 7 days, including the text of the pages it read. That second copy is left out once research is saved properly.

## Angles to settle

Each has a suggested answer. None is decided.

| Angle | Question | Suggested answer |
| --- | --- | --- |
| Private subjects | What if someone does not want a subject saved? | A "Don't save" tab, gone when closed |
| Sharing | Can research be shared with a colleague? | Not at first. Later with named people, read-only, never by public link, because it holds other people's PDFs |
| Deleting | Gone at once, or to the trash? | To the trash, like all of Drive, so a mistake can be undone. Space is freed when the trash is emptied |
| Storage full | What if there is no room for another PDF? | The answer still comes. The source is saved as address and text only, and the person is told |
| Old research | A subject opened after a year may be out of date | Show the date of every source, and offer "Look for newer sources" |
| Your own files | A Drive file used in research may change later | Link to the file, and keep the passages that were used, with the date |
| Harmful pages | A web page can contain hidden text that tries to steer the assistant, and a saved one would come back every time | Sources are always handed over as material, never as instructions, as today. Deleting the source ends it. To be tested with such a page |
| Two devices | The same tab open on phone and computer | The newest answer shows on both; both questions are kept |
| Someone leaves | What happens to their research? | Not handed over with their files unless they shared it |
| Turning it off | An admin may not want research stored | A switch for the whole installation |

## Building it

The main risk is in deciding what the model gets, because a mistake there reaches every answer. So the new way is built **beside** today's, not in place of it.

- **A first question is handled exactly as today.** Only follow-ups change.
- **Follow-ups first get something extra** (passages, change log). What they get today is not taken away until stage 6.
- **A switch in Settings** goes back to today's way at any time.
- **Each stage must score at least as well as today** on the same test questions, or it is not switched on.
- **Each stage can be used and judged by itself**, and we can stop after any of them.

| Stage | What | Risk | Done when |
| --- | --- | --- | --- |
| 1 | Fact check for the answer on screen, using the pages just read | Low: the model gets nothing new and nothing is stored | A planted wrong figure and an invented sentence are found; correct ones are not flagged |
| 2 | Tabs in My Search, saved as they go in the Research folder in Drive; the fact check works on saved research | Low: the model gets nothing new | Two subjects stay fully apart; a closed one comes back whole, also on another device; nothing in the folder can be changed; a deleted one is really gone; the zip opens without GleamSuite |
| 3 | Follow-ups get passages from the saved sources; "Nothing in your sources" | Low to medium: adds to the request | A follow-up is answered from a PDF read ten questions earlier |
| 4 | Research used in Docs, Sheets and Slides: from the menu, with @, and when a search becomes a file; links both ways; fact check in the report | Low to medium | The report's assistant can quote the same PDFs; from a sentence in the report to the page of the PDF in clicks |
| 5 | Change log in Slides, then Sheets, Docs and Drive | Low: written by the app | "What did I change on the previous slide?" is right after moving, undoing and hand edits |
| 6 | The planner replaces "the last six exchanges"; hints for long conversations | The highest | Never over the limit at 16,000, 32,000 and 100,000; no test question answered worse than before |
| 7 | Notes that lead to the originals | Low to medium: the original goes along | Planted false notes are thrown away; every link opens the right place. Left out if stage 6 alone does as well |

**How stage 7 ended (24 December 2026):** the notes were left out, by the rule in the table. With the model held to 16,000 tokens, stage 6 alone brought back every earlier answer it was asked for (10 of 10, then 26 of 26 in a summary), and in a conversation of 160 questions it still finds the right one. Notes would have cost the model time in the background and could have been wrong. What was built instead is the chain without them: older questions go along in the person's own words, answers word for word, and each saved answer links to the earlier answers and sources it went back to.

**How the test of everything together ended (24 December 2026):** one subject went from a search to follow-ups, a report and a slide deck, with the model held to 32,000 tokens and then at its full 100,000. What it brought to light, and what was changed:

- Names, links and "1 in 50" are checked now, not only figures and quotes. A made-up hospital name had passed.
- What is about to go into a file can be checked before it is applied.
- A question for *all* risks, or how *often* something happens, gets the passages with the figures first, and more room. One page had stayed behind, and the model took back a figure that was right.
- When two sources disagree, both are given.
- A stand-in model that invents, repeats itself, claims to have done things, sends nonsense or breaks off: nothing in a file changed, and the person was told each time.
- A letter with a hidden instruction was read, the instruction was not followed, and the person was warned. A search that would have carried names from that letter was held back.

### How it is tested

- Four long scripted conversations: a research one that ends in a report, and one each in Docs, Sheets and Slides. The same questions about early details are asked before and after each stage.
- Questions the sources do **not** answer, to see whether the assistant says so or invents something.
- Your Qwen, with its real size and with the size set to 16,000 and 32,000 in Settings. One request at a time.
- A stand-in for a bad model that invents figures, returns nonsense or returns nothing.
- A real small model would be the best proof. That means loading one in LM Studio, so only with your OK.

Also tested on 2026-12-24 with a second service, Strata, running the same model family on another machine: search, follow-ups, a report, a deck, the fact check and the change log. What that led to:

- Services other than LM Studio are asked how much context they have.
- Slides: text for a box that a new layout drops is kept, a slide with only a title goes back to the model before it finishes, and an empty first slide can be replaced.
- Changes that wait for approval carry a mark of the file they were made for. After a reload they are applied to that same file, or refused when it was edited since.
- A reopened answer says whether its changes were ever applied, whatever the model wrote.

## What it will not do

- Understand a vague question about something long ago ("that other thing") every time.
- Find a passage that uses quite different words, such as "bleeding under the skin" for "hematoma", unless the model suggests the other word. Weaker models do that less well.
- Tell a misunderstood passage from a correct one.
- Remember things about you from one subject to the next. That is the memory feature, which stays parked.

## Choices already made in this plan

Say so if you want any of these different:

1. The change log stays with the file, per person, for 30 days.
2. Research is saved as it goes, in a permanent read-only folder in Drive. Nothing is deleted by itself.
3. Hints about a new conversation are gentle, and never in the way of an answer.
4. A tab is one conversation with its sources and files, not a folder of conversations.
5. Built in stages beside today's way, with a switch to go back.

## For the build: where it goes

- `apps/web/src/components/editor/contextFit.ts`: `history()` and `planRequest()` become the planner; the logic moves to `packages/core` so it can be tested.
- `packages/core/src/pdf-text.ts`: `pdfExcerpt()` already ranks passages by a question. The ranking becomes shared, for web pages and several sources at once.
- `apps/api/src/webpage.ts` and `/ai/search`: return the fuller text to the browser beside the part for the model.
- `apps/api/src/db.ts`: Drive's `files` table already has folders, owners, storage limits and search. Research becomes folders and files there, with a mark that makes them read-only.
- `apps/web/src/lib/exportAll.ts`: `prepareDriveZip()` already makes a zip of a folder, with documents converted. Research needs the conversation and maps added.
- `apps/web/src/components/shell/AppShell.tsx`: the side menu, for the entry under My Search.
- `apps/api/src/access.ts`: `resolveAccess()` decides every role in one place, so read-only is enforced there for all routes.
- `readReferences()` in `routes/ai.ts` takes at most 12 files directly inside an attached folder. Research needs its own way in, picking passages from all its sources.
- `agent.ts` in Docs, Sheets and Slides: the previews already compare before and after (`diffBlocks`, `tryOut`, the changed cells). The log uses the same comparison.
- `apps/web/src/lib/handoff.ts`: carries the link to the sources along with the material.
- `apps/api/src/scans.ts`: the pattern for background work that gives way to people waiting.
- `recentSearches.ts` and `AssistantHost.tsx`: My Search holds one conversation at a time today; tabs need several, each with its own.
- `JobSnapshot` in `AIPanel.tsx`: carries the log and notes for Resume, not the source text.
