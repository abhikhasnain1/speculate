---
title: Getting started
section: Start here
order: 1
summary: What Speculate is, how to start with the sample or your own texts, and a first question to ask.
---

Speculate is a desktop app for making new writing out of old texts. You bring in books and poems, it reads them into a searchable map of meaning, and you use that map to find passages, swap words in your own writing and lay the result out as a small printed zine.

Everything runs on your computer. Nothing is uploaded, and this Wiki is bundled with the app, so it works offline too.

## Two ways to start

The first time you open Speculate you see the **Welcome** screen: a title, one line, and two equal cards.

![The Welcome screen on first run, with the sample project card on the left and Start with your own texts on the right.](images/getting-started-welcome.webp)

- **What's in a Sci-Fi Poem** is a ready-made project: 21 public-domain science fiction books, 36 poems, a map, some reworked poems and ten zines. Choose **Open the sample** and look around before you import anything of your own. See [The sample project](/wiki/sample-project).
- **Start with your own texts** lists the formats Speculate reads (EPUB, PDF, DOCX, TXT and MD) and has an **Import** button. See [Sources and importing](/wiki/sources).

A quiet **How it works** link under the cards opens this Wiki, and **Skip the intro** takes you straight to the app.

Once you have something in your library, Welcome becomes **Welcome back**. It drops the two cards and lists what you were working on under **Continue**: the databases, texts and zines you used last.

![Welcome back, with the databases of a library under Continue.](images/getting-started-welcome-back.webp)

You can bring the first-run page back at any time. Press [[Mod+K]], type "welcome" and choose **Show the welcome intro**, or use **Settings, About, Show the welcome intro again**. It changes none of your data.

![The command palette after typing "welcome", with Show the welcome intro at the top.](images/getting-started-palette.webp)

## A first question

The quickest way to see what Speculate is for is to ask the sample a question.

1. Open the sample and, in **Observe**, choose the database **Science fiction, 1666 to 1935**.
2. In the search box write a phrase in your own words: *a stranger from another world*.
3. Press Enter.

The question does not have to appear in the books word for word. Speculate compares meanings, so the ten best passages light up on the map and list on the right. The top two came from *A Princess of Mars* (John Carter explaining how he came to Barsoom) and *Mizora* (a speech about strangers being friends), two books written thirty years apart that share little but the idea.

![Observe after searching for "a stranger from another world": ten numbered points on the map and the matching passages from A Princess of Mars and Mizora on the right.](images/getting-started-first-search.webp)

A search has to read your question with the embedding model, so it needs Ollama running. See [Databases and embedding](/wiki/databases). What you do next with the results is in [Observe](/wiki/observe).

## The loop

1. **Import** books and other texts as [Sources](/wiki/sources). Before you embed a book you can [preview its passages](/wiki/passage-preview) and leave out what is not the story.
2. **Embed** them into a [Database](/wiki/databases), which lets Speculate compare passages by meaning. This is the one step that needs Ollama.
3. **Observe** the database: ask it a question and see which passages answer, on a map. Save a useful set of results as a [Group](/wiki/groups), or find the words and passages that carry a theme ([Theme words and labels](/wiki/theme-words-and-labels)).
4. **Compose**: write or open a text, and replace its words with words drawn from a group ([Compose](/wiki/compose)). You can lean the swaps toward a theme ([Steering swaps by theme](/wiki/compose-steering)).
5. **Publish**: lay the result out as a [Zine](/wiki/zines) and print or export it.

The sidebar on the left follows this order: Library, Write, Explore, Publish. [[Mod+K]] opens the command palette, which can take you anywhere, and [[F1]] opens this Wiki.

## Your first import

1. Open **Sources** from the sidebar, or press [[Mod+1]].
2. Choose **Import**, press [[Mod+I]], or drop files anywhere on the window.
3. Pick EPUB, Word, Markdown, text-based PDF or plain text files. See [Sources and importing](/wiki/sources) for the details.
4. Select the sources you want, then choose **Embed** to build a database. If Ollama is not set up yet, [Databases and embedding](/wiki/databases) explains how.

## Where your data lives

Speculate keeps its own data in a folder called `data-v2`. On Windows that is `%LOCALAPPDATA%\Speculate\data-v2`. It holds the database, the vectors, zine images, exports and the trash. **Settings, Data** shows the exact path, its size and the number of files, and opens it in Explorer.

The files you import are not copied there. Speculate remembers where they are and reads them in place. (Books that arrive inside a project file, such as the sample's, are the exception: they are kept in the data folder.) To move a whole line of work to another computer, use a [project file](/wiki/project-files). For a safety copy of everything, see [Backup and restore](/wiki/backup-and-restore).

## Finding your way around

- **Projects** group a line of work. They are optional. See [Projects](/wiki/projects).
- **Search** ([[Mod+Shift+F]]) looks through titles, authors, tags, descriptions and the text of your own writing.
- **Jobs** (the ring at the bottom of the sidebar) shows long tasks such as embedding, exporting and importing while they run. When nothing is running the panel says "Nothing running".
- **Settings** ([[Mod+,]]) holds appearance, sound, models, data, tags, the shortcut list and About.
- **The top bar** always has two small icons beside the **Menu** button: the theme and sound. The theme button cycles **System**, **Light** and **Dark** with one click, and its label says what the next click will do. Sound is muted until you turn it on: click the icon to mute or unmute; right-click or the small arrow opens the two volume sliders. The Menu has the same two under View: **Switch theme** and **Mute sound** (it reads **Unmute sound** while sound is off).
- **Escape** closes dialogs and sheets. If you have typed something, Speculate asks "Discard changes?" first. See [Keyboard shortcuts](/wiki/keyboard-shortcuts).
- Each screen comes back the way you left it: the space you were in, its lists with their search, sort and filters, a zine on the page you were editing, and the tab you were on in Settings.
- Something not working? See [Troubleshooting](/wiki/troubleshooting).

### Settings

**Settings** has seven pages down its left side. **Appearance** holds the theme, the interface size (90% to 150%), whether the sidebar is expanded or collapsed, and **Reduce motion**. **Sound** mutes or unmutes and sets the ambience and interaction volumes. **Models** tests the connection to Ollama. **Data** is for the data folder, [backups](/wiki/backup-and-restore) and logs. **Tags** opens the tag manager ([Tags and Trash](/wiki/tags-and-trash)). **Shortcuts** lists every key. **About** shows the version and has **Licences**, **Open logs**, **Copy diagnostics**, **Open the Wiki** and **Show the welcome intro again**.

![Settings, Appearance: theme, interface size, sidebar and Reduce motion.](images/getting-started-settings-appearance.webp)

![Settings, About: version, engine, Licences, Open logs, Copy diagnostics, Open the Wiki and the welcome intro button.](images/getting-started-settings-about.webp)

### The theme button

A new install starts in **Dark**. Click the theme icon in the top bar three times and you go through **System** (which follows Windows), **Light** and back to **Dark**. Nothing else changes, so it is a quick way to check a zine page or a map in both.

![The top-bar theme button cycling the app from Dark to System (light on this computer, following Windows) to Light and back to Dark.](images/getting-started-theme-anim.webp)

### Jobs

![The Jobs panel when nothing is running.](images/getting-started-jobs.webp)

Long tasks run in the background and report here. See [Databases and embedding](/wiki/databases) for an embedding job and [Project files](/wiki/project-files) for an export.
