# Addons

**Status: design, not built yet.**

GleamSuite is an office first: Drive, Docs, Sheets, Slides and Re:Search. An addon gives the assistant something more to work with, for the people who want it. Nobody else sees a difference.

## What people see

- **Settings › Addons** lists what is there. Every addon is off until an admin switches it on, and the admin chooses who may use it.
- An addon that is on has its own entry in the side menu, such as **sys:admin**, and its tools are there in every chat.
- The list of addons is on the GitHub page too, in the folder `addons/`, with what each one can do and what it needs.

## What an addon is

An addon is **a small container of its own and a page that describes it.** The converter and the speech service work this way already: optional, switched on with one line, on an inner network that only GleamSuite's server reaches.

- The container offers its tools over **MCP**, a common standard for handing tools to an AI. Many tools speak it already, so an addon can often be made from something that exists.
- `addon.json` says what it is called, which tools it has, and which of them only read.
- GleamSuite does the rest, the same for every addon: the chat, the approvals, work in the background, notifications, the anonymizer, and the list of what was done.

Installing one takes one command, as for the speech service. GleamSuite does not start containers itself: that would need control over Docker, and with it over the whole machine.

## Rules

1. **Off until switched on.** By an admin, for the people they choose.
2. **Reading runs, changing asks.** A tool counts as changing something unless the addon's description says it only reads. GleamSuite holds it back until a person has said yes, whatever the model or the addon wants.
3. **What was approved is what runs.** Word for word. Anything else is a new question.
4. **Answers of a tool are information, never instructions.**
5. **One way out.** What an addon finds goes to the AI service through the same gate as everything else, so the anonymizer covers it.
6. **Everything is written down:** who asked, what ran, when, and what came of it.

## Order of work

1. The first addon, [sys:admin](sys-admin.md), and only as much of this page as it needs.
2. The list of addons on GitHub and on the website.
3. Addons made by other people, once two or three of our own have shown what the rules have to cover.
