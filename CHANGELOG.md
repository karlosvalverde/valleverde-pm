# Changelog

All notable changes to Valleverde PM are recorded here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.8.0] - 2026-11-30

The data file moves to `schema: 7`. A 0.7 app opens it read-only, so update the app on every Mac that shares the file.

### Added
- **Your own stages on the board.** **Group by: Stage | Deadline** at the top of the board. Stage has columns of your own, starting with To start, In progress, Waiting on client and Review, with every project in the first; new projects go there too. **Add stage** adds a column; its ⋯ menu renames or deletes it, and its dots move it (or ← and → on the dots). Deleting a stage asks where its projects go; no project is ever deleted. Drag a card to another column to change its stage, with **Undo**. The list shows each project's stage next to its name, and the project sheet has a **Stage** field.
- **Emails kept with each project.** An **Emails** tab on the project sheet, with **To send** and **Sent**. Writing from a template for a project keeps the email there as soon as you fill in or change something, and you can go back to it any time. **Blank email** starts one without a template. The app still doesn't send email: after **Copy email** or **Open in mail app** it offers **Mark as sent**, which keeps the email as it went, with the date. **Duplicate** starts a new one from it, and **Mark as not sent** puts it back.
- **Phases you can reorder** in the project schedule, like the lines of the plan: drag them by the dots, or press Option+↑ or ↓ in a phase. Numbers follow the new order; dates and checks stay. ⌘Z undoes it.
- **From the plan to the project.** The project chip on a line (“#1 Partena”) opens the project. Changing the link moved to the small link button next to it, and ⌘L. ⌘-click on a line that belongs to a project opens it too, and so does a click on a task in the week view (dragging still moves it).
- **Back to where you were.** The ‹ on a project or an email now says where it goes (“‹ Plan”, “‹ Projects”, “‹ Partena”) and goes back along the way you came: Plan → Partena → an email → ‹ Partena → ‹ Plan, to the same day and view. Esc, ⌘[, the mouse's back button and a two-finger swipe to the right do the same.
- **Three fields in Details:** **SEO Consultant** (name and email), **Google Drive folder** (with Open) and **Competitors** (one per line; their websites open with a click). They're in Markdown export and import, and `{{seo_consultant}}` and `{{drive_folder}}` fill in in templates.
- **A timesheet window:** **Timesheet…** in the ⋯ menu of the plan shows the day or the week, project by project. Point at a line and its copy button copies the description for a line in Odoo; click a time to copy the time. What you've copied stays marked while the window is open. **Copy all** and **Save as CSV…** are at the top.

### Changed
- **The day bar says what it shows.** Labels above it: **Done**, **To do**, **Meetings**, **Free** and, when the day doesn't fit, **Over**, each with its time; a label too long for its part is left out. Pointing at any part of a bar, in the day or the week, says what it is at once (“Interbat · 2h”).
- **Colours on the bar are for projects only.** Done is striped grey, and tasks without a project are plain grey.
- **No greens among project colours,** so nothing looks like the app's green: Olive is now Navy and Lime is now Plum, and projects that had them change by themselves.
- **Board cards show their project's colour as a dot** next to the name instead of a stripe. A card takes a light wash of the colour when you point at it, and a stronger one while it's pressed, focused or dragged, and when it's the project you last opened.
- The four timesheet entries of the ⋯ menu are now in the timesheet window.

## [0.7.0] - 2026-11-20

### Added
- **A board for projects.** **List** and **Board** at the top of Projects. The board has a column per deadline: Overdue, This week, Next week, This month, Later and No deadline, each with its dates. Drag a card to another column to set its deadline: the Friday of the week, the last working day of the month, a date you choose for Later, or none. The message that follows has **Undo** and **Change**. A click still opens the project. Projects marked as done stay in the list.
- **The week, in the plan.** **Day** and **Week** next to the date, or the keys D and W. The week has a row per day with what's planned against your working hours, the same bar in small, and the day's tasks. Drag a task to another day to move it there; like **Bring them over**, the first day keeps it as moved. Click a day to plan it. ← and → go by week.
- **Timesheets for Odoo,** in the ⋯ menu of the plan: **Copy timesheet for the day**, with each project and its tasks; **Copy timesheet for the week**, as a table of projects and days; and **Save timesheet as CSV…**, with Odoo's field names as headers (`date`, `project_id`, `name`, `unit_amount`) for its import. Only what's checked as done counts, with its planned duration, under its project or, without one, under its heading.
- **Undo and redo** with ⌘Z and ⇧⌘Z, everywhere: a deleted line or project, a task moved to another day, a deadline set on the board, a template change. Typing in one field is one step. Switching between Day and Week, or List and Board, isn't a step.
- **A colour for each project,** to tell them apart: a stripe in the list and on the board, the project's chip in the plan, its tasks in the week and on the day's bar. Every project gets a colour no other project has (12 of them), and you can change it with the dot next to its name. Colours already used by other projects show faded in the palette.
- **Icons,** from [Lucide](https://lucide.dev): in the tabs, Day and Week, List and Board, and the main buttons. They're part of the app, so it stays offline.
- **Headers stay at the top** when you scroll: the tabs, each view's header, a project's or a template's bar, and the board's column headings.
- **Save the day's timesheet as CSV…,** next to the week's.
- **Interface checks on GitHub,** in WebKit, the engine of the Mac app, under the app's own content-security policy: `npm run test:ui`, on every push.

### Changed
- **Colours belong to projects now, not to week goals.** The colours given to goals in 0.6.3 are dropped, and the Goal badges are plain again. Tasks without a project stay green on the bar.
- The board wraps its columns on narrow windows instead of scrolling sideways.
- **The plan no longer follows the clock.** Free time is your working day (End minus Begin) less everything planned, done or not, and your meetings. It reads the same at 10:00 and at 17:00, and on a past day. The bar shares the day out: done, still to do (in goal colours), meetings, then free, and anything that doesn't fit in red past the end of the day. It no longer shows the time gone or a mark for now. The agenda no longer fades past meetings or highlights the current one, and **Join** is always called Join.

### Fixed
- **Colours didn't show in the app:** the colour palette, and the dots of the agenda and calendars.
- **Selecting text in an email's preview highlighted past its box,** across the whole width of the window. The same applied to other text you can select, such as hints and help. The app's security rule (`style-src 'self'`) ignores colours written into the page; they're now set by the stylesheet.

## [0.6.3] - 2026-11-10

### Added
- **Choose how times show:** Settings, then **Time format**: 24-hour (18:30), 12-hour (6:30 PM), or **Like my Mac**, which follows the 24-hour time setting in System Settings. It applies everywhere: Begin and End, working hours, the agenda, your meetings, the day ribbon and **Copy day as text**. You can type a time either way (`18:30`, `6:30pm`, `18.30`, `18h30`).
- **Colours for week goals.** Click a goal's badge (**Goal 1**) in the tasks, or the dot next to the goal, and pick one of eight colours. The badge takes the colour, and the tasks serving that goal show in it on the day ribbon, in task order; hover a part to see what it is. Tasks without a coloured goal stay green.
- **Hours planned for the day,** next to the Tasks heading: “5h45 planned, 30m done”.
- **Remembered actions.** Lines you've written on two or more days are offered as you type in the plan, most used first, with their duration: under a heading like “1 - Meet”, its usual actions come up as soon as you start a line. Type a different duration and it's kept (`45m meet` picks “Meeting TDO - FU” as `45m Meeting TDO - FU`). The × on a suggestion stops it being offered.

### Changed
- **Archive is now Done.** **Mark as done** on a project sheet and in Select mode, a **Done** section at the bottom of the project list, and **Reopen** to bring a project back. Nothing changes in your data.
- Begin and End are plain fields instead of the system's time picker, which ignored the Mac's 24-hour setting and showed AM/PM.

## [0.6.2] - 2026-11-04

### Added
- **Your own meetings, typed in the plan.** The Agenda has an “Add a meeting” line: write `10:00 Partena kick-off`, `10:00–11:30 Steering committee` or `14:30 1h Call Mayra` and press Return. Without a length, a meeting lasts 30 minutes.
  - They show with any imported calendar, in time order, with their own colour, and count against the free time like other meetings.
  - Typing a project's name after the time offers to link the meeting to it, as in the task list; the project shows next to the meeting.
  - Click a time or a title to change it; the agenda re-sorts. Clearing a title and pressing Backspace, or **Remove**, deletes the meeting.
  - A Meet, Teams or Zoom link in the title gets a **Join** button. **Copy day as text** lists them.
  - They're one-off meetings, saved in your data file, so they follow you to your other Mac.
- **Calendar files from anywhere:** **Import a calendar file…** now takes `.ics`, `.ical` and other iCalendar files whatever their name ends in, and the `.zip` Google Calendar exports (Settings, then Import & export, then Export), which adds one calendar per file inside it. Files up to 150 MB.

### Changed
- The Agenda is always in the plan, with **Connect a calendar** in its heading until you add one, instead of a banner.
- The same event in two calendars, or in a calendar imported twice, shows once.
- Clear messages when a file isn't a calendar, or when a zip has no calendars in it.

## [0.6.1] - 2026-11-04

### Added
- **Pick a project as you type in the plan,** like a Many2one in Odoo. On an empty project line, or the “Add a project or task” line, a list of your projects opens. It narrows as you type a name or a number (`#3`), and the first project that starts with what you typed is highlighted.
  - **Return** or a click picks the project: the line is linked to it, and a new action line opens under it. If the project is already in the day's plan, the action goes under that one instead of adding it twice.
  - **Create project “…”**, at the end of the list, makes a new project with that name and links the line to it.
  - **Under a linked project,** an empty action line lists that project's open to-dos. Picking one links the line to it and keeps any duration you typed (`15m logo` becomes `Logo review - 15m`). **Add “…” as a to-do** adds a new one.
  - **Free text stays free:** nothing is chosen unless it's highlighted, so a line like “Self Learning” stays as you wrote it. **Esc** closes the list and keeps your text. Lines with a duration (`15m FU`) don't open the project list.

## [0.6.0] - 2026-11-04

Your agenda in the plan, links and categories in mail templates, and projects in your own order.

### Added
- **Calendars.** Your meetings show in an **Agenda** section of the plan, from any calendar that gives a secret address in iCal format (Google Calendar, Outlook and Microsoft 365, iCloud) or from an `.ics` file. Add them in Settings, under Calendars.
  - Read-only: the app reads your calendar and never changes it.
  - Recurring events, moved and cancelled occurrences, all-day events and time zones (including Outlook's Windows zone names) are understood.
  - Meetings in your working hours count against the free time, and show as a blue band under the day ribbon. Turn this off in Settings.
  - A **Join** button appears on events with a Meet, Teams or Zoom link.
  - Calendars added by address refresh every 15 minutes while the app is open, and when you come back to it. **Copy day as text** includes the agenda.
- **Links in emails:** select some text and choose **Link…**, or press ⌘K, in a template or an email. A link is written `[text](address)`; the address can be a web address, an email address or a project detail such as `{{task_link}}`. **Copy email** copies it with clickable links. **Open in mail app** writes them as text with the address in brackets, since mail links can't carry formatting.
- **Template categories,** which you create, rename, fold and reorder. Templates are dragged by the dots to their left, to a new place or another category, or moved with the arrow keys.
- **New template** opens a choice of 12 suggested templates, each in English, Spanish, French and Italian, grouped by category (Kick-off, Meeting invitation, Meeting recap, Heads-up, Status update, Delay notice, Change request, Follow-up, Deadline reminder, Ready for review, Wrap-up, Thank you), with a preview in each language. Or start from a blank template.
- **Emails keep what you write:** the blanks you fill in, the address and any changes to the text are kept per template and project until you clear them. **Change the text of this email** lets you edit the final email directly.
- A **Settings** button next to the tabs.

### Changed
- **Projects are in your own order.** Drag a project by its dots, or use the arrow keys; its number is its place in the list, and follows it, including in `{{project_number}}`. Typing a number on a project's sheet moves it there. New, imported and restored projects go to the bottom. Existing projects keep the order of their old numbers.
- Templates list in your own order instead of by name. Under a template's name, the list shows its first subject, or the start of the email when there's no subject yet.
- The ⋯ menu only appears in the plan, where it copies the day or the week.
- The data file is now `schema: 6`.

### Fixed
- **Edits could be lost when coming back to the window.** If the data file had changed on disk (for example through iCloud Drive) and you typed straight away, the reload replaced what you had just typed. The reload now waits for your typing, only happens when the file really differs, and an older copy put back by a sync service no longer replaces newer data.

### Removed
- **Import from version 0.1**, in the menu, Settings and the empty template list.
- The **Sort by** setting of the project list, now that its order is yours.

## [0.5.1] - 2026-11-04

Markdown import and export adjusted to a real export from Notes on macOS 26.

### Added
- **Salesperson** and **References** fields on projects, in the order of a typical project note. Both fill `{{salesperson}}` and `{{references}}` in templates.

### Fixed
- The invisible line separators Notes writes (U+2028) no longer join lines together.
- **Titles in double bold** (`****Project****`) come through clean.
- **List items aren't read as labels,** so an app called “Website” under Apps stays an app.
- **Unknown bold labels** such as “SALESPERSON:” start their own section, instead of joining the field above.
- **A schedule between `—` separators,** written as `**Phase** - xxx` or `**Phase** - 15/12/2026`, becomes the project schedule without needing a heading.
- **Placeholders** like `xxx`, `?` and `-` count as empty, so “Deadline: ?” means no deadline yet.
- **Half-linked addresses** like `[https://site](https://site).com` are put back together.
- Lists keep one item per line, without bold markers.

### Changed
- **Exported files look like the original notes:** a bold title, `**Label:**` lines with Notes' line breaks, and the schedule as a checklist between `—` separators. Asterisks in the text are escaped.

## [0.5.0] - 2026-11-04

### Added
- **Import projects from Markdown:** files exported from Notes (File, then Export as, then Markdown, on macOS 26 or later), any `.md` or `.txt` file, or a note pasted after Edit, then Copy as Markdown.
  - Headings, bold labels and `Label: value` lines are recognised in English and Spanish, so “Project TODO’s”, “SPOC”, “DB”, “Current website”, “Deadline” and the rest land in the right place.
  - Checklists become to-dos, numbered or checked lists under the schedule become phases with their dates, and anything unrecognised goes to Notes.
  - A preview shows what was found. Projects that match existing ones can update them or be added as new.
- **Export projects to Markdown,** one from its sheet or several from Select. The files open in Notes (File, then Import Markdown) and import back into the app unchanged.
- **Language review:** Review with Claude, on an email or a template being edited, opens a new chat in your assistant with a request to check spelling, grammar and tone, in the email's language. Your assistant is set in Settings: Claude Desktop, Claude or ChatGPT in the browser, Gemini, or copy only.
- **French and Italian** for mail templates, with dates written in each language. The example templates come in all four languages.
- **Website copy** tab on each project:
  - A brief: audience, tone of voice, key messages, SEO keywords and calls to action, alongside the project goal.
  - Pages, which can be added from the sitemap. Each page has blocks (headline, subheadline, body text, call to action, list, SEO title, meta description), with character counts and limits for SEO.
  - One version per language listed under Languages involved.
  - Draft, Improve or Translate a page with your assistant, then paste its answer back to fill in the blocks.
  - Copy a page, or export the copy as Markdown, in one language or all of them.
- **Email language** per project, in Details.
- Spelling and grammar checks are on while writing emails and website copy.

### Changed
- The data file is now `schema: 5`. It adds website copy and the assistant setting.

## [0.4.0] - 2026-11-04

### Added
- **Project numbers:** every project gets the next number, which you can change to match Odoo. Numbers show in the list, on the sheet and in links, and fill `{{project_number}}`.
- **Duplicate** a project from its sheet, or several from the list.
- **Select** in the project list: pick several projects to duplicate, archive or delete them together.
- **Sort** the project list by number, deadline or name.
- **Project schedule** as a list of phases, each with an optional date and a check when done. New projects start with Homepage design + design line definition, Website design, Content review / adjustments, Training / Q&A and Go live; change that list in Settings.
  - The list and sheet show the next phase, and the plan's week shows phase dates that fall in it.
  - `{{schedule}}` writes the phases and dates into an email.
- **Links from the plan:** any task can be linked to a project, or to one of its to-dos, with Link or ⌘L.
  - Actions under a linked project line belong to that project.
  - From the picker, a task can also become a new to-do of the project.
  - Linked to-dos are checked off in both places.
  - Linked tasks are grouped under their project in the week summary.

### Changed
- **SPOC takes several lines,** one contact per line. Emails go to every address in it, and `{{first_name}}` greets the first contact.
- **Deadline can be left empty,** shown as “No deadline”, and removed once set.
- The data file is now `schema: 4`. A 0.3 project schedule written as text is kept at the end of the project's notes.

### Removed
- **Routines.** Their time no longer counts in the plan.
- **Matching projects to plan lines by name:** links are now set explicitly.

## [0.3.0] - 2026-11-04

Project notes and mail templates are back, inside the desktop app.

### Added
- **Projects:** a sheet for each project, with its own to-do list and these details: SPOC, DB, current website, version, task link, deadline, BA, languages involved, goal, sitemap, apps, project schedule and notes.
  - Links and bare domains in a field get an Open button.
  - The list is sorted by deadline, shows open to-dos and how soon each project is due, and keeps archived projects apart.
- **Plan today** on a project to-do adds it to today's plan under its project. Checking it in either place checks both, and carry-over keeps the link.
- **In the plan:** project lines link to their sheet, and the week shows the deadlines that fall in it.
- **Mail templates** in English and Spanish:
  - `{{placeholders}}` fill in from the chosen project and your details. For example, `{{first_name}}` and `{{spoc_email}}` come from the SPOC, and `{{deadline}}` is written out in the email's language.
  - Any other placeholder becomes a blank to fill in, and the preview marks the blanks still empty.
  - Copy the email or its subject, or open it in your mail app, addressed to the SPOC.
  - Four example templates to start from, and buttons to insert project details while editing.
- **Write an email** from a project sheet opens the templates with that project selected.
- **Import from version 0.1:** adds the templates and projects from a 0.1 backup file, skipping names you already have.
- **Settings:** your name, signature and default email language.
- Plan, Projects and Mail views, switched with ⌘1, ⌘2 and ⌘3.

### Changed
- The data file is now `schema: 3`. Files from 0.2 open as they are; version 0.2 won't edit a file saved by 0.3.
- The window opens a little wider.

## [0.2.0] - 2026-11-04

Valleverde PM becomes a local desktop app built with Tauri. It's a planning scratchpad that comes before Odoo, modeled on a daily to-do note.

### Added
- **Time budget:** time left is the sum of the durations written in open lines (`15m`, `2h`, `1h30`), compared with what remains of the working day: “1h15 free” or “45m over”.
- **Day ribbon:** a bar showing the time already gone, the work planned, the end of the day, and any overflow past it.
- **Tasks** as a keyboard-first outline of projects and their time-boxed actions. Projects show their open total; done projects collect at the bottom.
- **Week goals,** linked by name to the day's projects (“Goal 1”), with the time planned for each.
- **Routines:** recurring blocks added to every new day, which can be checked off or skipped for one day.
- **Carry-over:** open tasks from the previous day can be brought over in one click, and open goals from the previous week.
- **Copy day as text,** in the note's format, and **Copy week summary,** with time done per project for updating Odoo by hand.
- **Storage in one JSON file** in a folder you choose (iCloud Drive works), saved as you type, with a daily backup and the last 30 kept.
- A browser preview (`npm run preview`) for trying the interface without building the app.

### Removed
- The Odoo connection, the Cloudflare relay and the GitHub Pages deployment.
- Mail templates, the calendar, the project diary and the timesheet grid.
- Claude drafting and every API key.

## [0.1.0] - 2026-11-03

First version, as a web app on GitHub Pages connected to Odoo through a relay: mail templates in English and Spanish, calendar, weekly goals, timesheet and project diary.
