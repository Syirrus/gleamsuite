# GleamSuite feature audit and build list

Compared with Google Docs, Sheets, Slides and Drive on 2026-12-23, at version 0.4.0.

**How it was done.** The GleamSuite side comes from reading the code, not from clicking through the app. The Google side comes from its help pages (linked at the end) and general knowledge of the products. Google's features vary by plan.

**Size** is a rough guide: **S** = a contained change, **M** = touches several parts, **L** = changes how files are stored or drawn.

**Standing rule.** Each editor feature ships together with its assistant tool.

**Progress.** Items marked ✅ are built. Phase 1 was finished on 2026-12-23, after version 0.4.0. Phase 2 is under way: the Sheets layout items (5, 7, 8 and 9) and the Slides items (6, 10 and 11) are built.

---

## Build list, most important first

### Phase 1: Never lose someone's work

| # | Feature | App | Size | Why it matters |
| --- | --- | --- | --- | --- |
| 1 ✅ | Protect unsent edits: warn before closing, keep a copy in the browser | Docs, Sheets, Slides | S | Edits made while offline live only in the open tab. Closing it loses them, with no warning. |
| 2 ✅ | Complete Excel export and import | Sheets | M | Export drops fonts, text sizes, strikethrough, decimal places, highlight rules and charts, without saying so. |
| 3 ✅ | Look at an old version before restoring it, with changes marked | Docs, Sheets, Slides | M | Today you see only a date and a name, so restoring is a guess. |
| 4 ✅ | Transfer ownership | Drive | M | Files stay with their owner's account, even after that person is deactivated. |

### Phase 2: Things people need every day

| # | Feature | App | Size | Why it matters |
| --- | --- | --- | --- | --- |
| 5 ✅ | Wrap text, row heights, vertical alignment | Sheets | L | Every row is one fixed height, so long text is cut off. |
| 6 ✅ | Bullets, numbered lists, links and mixed formatting inside a text box; font per box | Slides | L | A box holds plain text in one style. You cannot bold one word. |
| 7 ✅ | Merge cells | Sheets | L | Used in most reports, invoices and forms. |
| 8 ✅ | Cell borders | Sheets | M | Printed sheets look unfinished without them. |
| 9 ✅ | Freeze columns | Sheets | M | Only rows can be frozen, so wide tables lose their labels. |
| 10 ✅ | Tables | Slides | L | None today. PowerPoint tables import as loose text. |
| 11 ✅ | Lines, arrows and more shapes | Slides | M | Only rectangles and ellipses exist, so no diagrams. |
| 12 | Formula suggestions and help while typing | Sheets | M | You must know each function's name and order by heart. |
| 13 | Missing everyday functions | Sheets | M | 97 exist. Missing: SUBTOTAL, CHOOSE, LOOKUP, SPLIT, ROW, COLUMN, OFFSET, INDIRECT, RAND, PMT, NPV, IRR, PERCENTILE and others. |
| 14 | Formulas that fill many cells: FILTER, SORT, UNIQUE, ARRAYFORMULA, then QUERY | Sheets | L | Many real Google spreadsheets depend on them. |
| 15 | Keep formatting when pasting from Excel, Google Sheets or the web | Sheets | M | Only plain text comes across. |
| 16 | Checkboxes and links in cells | Sheets | M | Basic for task lists and trackers. |
| 17 | Better charts: stacked, area, scatter, combo, axis titles, colours | Sheets | M | Only bar, line and pie, with a title as the only setting. |
| 18 ✅ | Put a chart from a sheet into a document or slide, with a refresh button | Docs, Slides | L | The core of most business reports. |
| 19 | Upload whole folders | Drive | S | The first thing anyone moving in will try. |
| 20 | Comments and suggestions kept in Word files | Docs | L | Comments are left out, and suggestions become ordinary text or strikethrough. |

### Phase 3: Working as a team

| # | Feature | App | Size | Why it matters |
| --- | --- | --- | --- | --- |
| 21 | Shared drives owned by the team | Drive | L | Every file belongs to one person today. |
| 22 | Request access, let editors share, end dates per person | Drive | M | Only owners can share, and "no access" is a dead end. |
| 23 | Notification inbox for shares, mentions and replies | All | M | Without outgoing mail set up, nobody is told anything. |
| 24 | Protected sheets and ranges | Sheets | M | Any editor can overwrite any formula. |
| 25 | Comments beside the text, and assigning them to someone | Docs first | M | Comments sit in a separate list and have no owner. |
| 26 | Suggestions that cover formatting, lists and tables | Docs | L | These changes apply at once, even in Suggesting mode. |
| 27 | Personal filter views, and sorting by several columns | Sheets | M | One person's filter changes the sheet for everyone. |
| 28 | Search inside uploaded PDF and Office files | Drive | M | Uploads are found by name only. |
| 29 | Pivot tables that update | Sheets | L | The result is a fixed copy that goes stale when data changes. |
| 30 | Named ranges | Sheets | M | Makes large spreadsheets readable. |

### Phase 4: Polish

| # | Feature | App | Size | Why it matters |
| --- | --- | --- | --- | --- |
| 31 | Right-click menus on text, cells and slide objects | Docs, Sheets, Slides | M | People right-click first. Drive already has this. |
| 32 | Live sum of the selection, double-click to fit a column, fill a series of dates | Sheets | S | Small habits people miss at once. |
| 33 | Title and Subtitle styles, space before and after, custom styles | Docs | M | Needed for consistent, good-looking documents. |
| 34 | Footnotes, and links to a heading or bookmark | Docs | M | Expected in reports, contracts and school work. |
| 35 | File preview inside Drive | Drive | M | Files open in a new browser tab. |
| 36 | Crop pictures, group objects | Slides | M | Basic layout work. |
| 37 | Save your own templates; more themes and layouts | All | M | 12 built-in templates, 4 slide themes, 5 layouts. |
| 38 | Object animations, such as bullets one by one | Slides | M | Only whole-slide transitions exist. |
| 39 | Quick insert by typing @ or / | Docs | M | Fast way to add people, files, dates and tables. |
| 40 | Columns, sections and table border styles | Docs | L | Needed for newsletters and formal layouts. |
| 41 | Empty the trash after 30 days, as a setting | Drive | S | Trash uses storage until someone empties it. |
| 42 | Tabs inside a document | Docs | L | Helps with long documents. |
| 43 | Shortcuts to files, and links that let others upload to you | Drive | M | One file in two places; collecting files from outside. |
| 44 | Signature requests | Docs, Drive | L | Useful, but a product of its own. Last on purpose. |

---

## Side by side

### Docs

| Area | Google Docs | GleamSuite |
| --- | --- | --- |
| Text, lists, checklists, line spacing | Yes | Yes |
| Title styles, paragraph spacing, custom styles | Yes | Headings 1 to 4 only |
| Tables | Yes | Yes, with merge and cell colour; no border styles |
| Pictures | Wrap, crop, free placement | Left, centre or right, sized by percent; no crop |
| Header, footer, page numbers, page size | Yes | Yes, one header for the whole document |
| Table of contents, outline | Yes | Yes |
| Footnotes, bookmarks, columns, sections | Yes | No |
| Tabs in a document | Yes | No |
| Suggestions | Text and formatting | Text only |
| Word files | Comments and tracked changes kept | Text and layout only |
| Linked translation, assistant on your own AI model | Different approach | Yes, a strength |

### Sheets

| Area | Google Sheets | GleamSuite |
| --- | --- | --- |
| Functions | Far more, including array functions | 97, no array functions |
| Wrap, merge, borders, row height, vertical alignment | Yes | Yes |
| Freeze | Rows and columns | Rows and columns |
| Filters | Shared and personal | Shared only |
| Dropdowns and validation | Many kinds | Lists and number limits |
| Checkboxes, cell links, named ranges, protection | Yes | No |
| Highlight rules | Conditions, formulas, colour scales | Conditions only |
| Charts | Many types and settings | Bar, line, pie |
| Pivot tables | Update with the data | Fixed copy |
| Formula repair across tabs by the assistant | Different approach | Yes, a strength |

### Slides

| Area | Google Slides | GleamSuite |
| --- | --- | --- |
| Text boxes | Full formatting, lists, links | Yes: formatting for single words, lists, links, fonts |
| Shapes | Many, plus lines and connectors | 25 shapes, plus lines and connectors that stay attached. The assistant draws whole diagrams |
| Tables | Yes | Yes |
| Charts | Yes | No |
| Pictures, video, audio | Yes, with crop | Yes, no crop |
| Align, distribute, snap, rotate | Yes | Yes |
| Group objects | Yes | No |
| Transitions | Yes | Fade and slide in |
| Object animations | Yes | No |
| Presenter view, notes, timer, laser pointer | Yes | Yes |

### Drive

| Area | Google Drive | GleamSuite |
| --- | --- | --- |
| Folders, stars, trash, grid view, multi-select | Yes | Yes |
| Folder upload | Yes | No, files only |
| Search | Names and contents, including PDFs | Names, plus contents of GleamSuite files |
| Preview | Inside Drive | New browser tab |
| Link sharing | Yes | Yes, with passwords and end dates |
| Transfer ownership | Yes | Yes, by the owner, or by an admin for a deactivated account |
| Shared drives, request access | Yes | No |
| Activity and notifications | Yes | Email only, when mail is set up |
| Organising by plain request, with approval and undo | Different approach | Yes, a strength |

---

## Left off on purpose

Set aside earlier, so not ranked: single sign-on, two-step verification, forms, calendar, chat, macros, full offline mode, phone and desktop apps, PDF tools, and web pages made from a sheet.

**Worth another look:** two-step verification, before anyone runs GleamSuite on the open internet.

## Sources for the Google side

- [Tables in Sheets](https://support.google.com/docs/answer/14239833?hl=en)
- [Sort, filter and filter views](https://support.google.com/docs/answer/3540681?hl=en&co=GENIE.Platform%3DDesktop)
- [Sheets function list](https://support.google.com/docs/table/25273?hl=en)
- [Linked charts, tables and slides](https://support.google.com/docs/answer/7009814?hl=en&co=GENIE.Platform%3DDesktop)
- [Animations and transitions](https://support.google.com/docs/answer/1689475?hl=en&co=GENIE.Platform%3DDesktop)
- [Document tabs](https://support.google.com/docs/answer/15499791?hl=en&co=GENIE.Platform%3DDesktop)
- [Signature requests](https://support.google.com/docs/answer/12315692?hl=en)
- [Sharing end dates](https://workspaceupdates.googleblog.com/2025/11/set-sharing-expirations-files-and-folders.html)
- [Activity view in Drive](https://workspaceupdates.googleblog.com/2023/10/new-view-in-google-drive-shows-recent-activity.html)
- [Trash and restore](https://support.google.com/drive/answer/2375102?hl=en&co=GENIE.Platform%3DDesktop)
