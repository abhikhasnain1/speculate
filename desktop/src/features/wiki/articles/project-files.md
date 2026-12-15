---
title: Project files
section: Start here
order: 4
summary: Save a whole project as one .speculate file, and bring one in on another computer.
---

A project file is one `.speculate` file that holds a whole [project](/wiki/projects). Use it to move your work to another computer, to hand it to someone, or to keep a snapshot of a line of work. For a safety copy of everything in your library, see [Backup and restore](/wiki/backup-and-restore) instead.

## What a project file holds

- the sources, and optionally their original book files;
- texts, with every version and effect;
- databases, with their vectors, maps and regions;
- paragraph groups, saved themes and saved labels;
- the choices a database was built with (Hide names and clustering vectors);
- collections, tags and details;
- zines, with their pictures.

Every kind of source Speculate can read travels, including Markdown and Word sources. Files made by earlier versions open too.

## Exporting a project

Open a project on the **Projects** screen and choose **Export…** in its inspector. The project's menu and the command palette have the same command.

![The Export project dialog for the sample: a summary of what goes in and two switches, Include the book files and Include prepared theme words, both on.](images/project-files-export-dialog.webp)

The dialog lists **What goes in**, for the sample "57 sources · 2 collections · 2 databases (18,077 passages) · 4 paragraph groups · 36 texts · 10 zines · 18 images". A one-line reminder asks you to share only books and texts you have the right to share. There are two choices, and the dialog says what each adds:

- **Include the book files.** On, the original book files go in (the sample's come to about 19.4 MB), so the sources open on the other computer. Off, the file is smaller, and sources show as missing on the other computer until you relink them. Passage text still travels inside the databases, so what you embedded can be read in the file.
- **Include prepared theme words.** It appears when a database in the project has a saved theme and its word list is prepared. It is on by default, and the dialog says about how much it adds (the sample's list is about 42 MB). With it on, a saved theme opens at once on the other computer. With it off, the other computer prepares the word list the first time a saved theme is opened, which takes minutes. When no database qualifies, the switch is off and says why.

Choose **Export…**, pick where to save it, and the work runs as a job. A notice says "Exporting 'What's in a Sci-Fi Poem'. It runs in the background. Progress is in Jobs." and, a few seconds later, gives the path of the new file with **Show in folder**. The suggested file name is the project's name in lower case with hyphens, and apostrophes dropped: "What's in a Sci-Fi Poem" becomes `whats-in-a-sci-fi-poem.speculate`.

In the **Jobs** panel the export is a row with a progress bar that ends "Done" and "complete · 126 of 126": the count of files written never goes above the total.

![The Jobs panel after an export: Exporting What's in a Sci-Fi Poem, Done, complete 126 of 126.](images/project-files-jobs.webp)

### Example 1: how much do the choices save?

I exported the sample twice, once with both switches on and once with both off.

| Export | Size |
| --- | --- |
| Book files and theme words | 119 MB |
| Neither | 64 MB |

The lean file is a little over half the size. It is still a whole project, since the 18,077 embedded passages, the maps, groups, texts and the zines are in it. What it lacks is the 57 original files and the prepared word list.

![The Export project dialog with both switches off: each explains what the smaller file will lack.](images/project-files-export-lean.webp)

## Importing a project

On the **Projects** screen choose **Import project…** (or use the command palette) and pick a `.speculate` file. Before anything is written, a preview shows what version of Speculate saved the file, its date and size, and:

- what will be added, one row each for sources, collections, databases, groups, texts and zines;
- what you already have and will be reused;
- what will be renamed, with "(2)" added, because you already have something with that name;
- book files that are not in the file, which will show as missing;
- theme words, listed as prepared, when the file carries them and they fit the database (if they do not fit, they are left out and prepared when first needed).

**Show every item** lists each one. Choose **Import project** to go ahead. Progress shows in the dialog and in **Jobs**.

### Example 2: bringing the lean file into a fresh library

I opened a clean copy of Speculate with nothing in it and imported the lean file from Example 1. The preview said: Sources 57 new, "57 book files not in the archive, so they will show as missing", Collections 2 new, Databases 2 new, Paragraph groups 4 new, Texts 36 new, Zines 10 new, and "Nothing in your library is replaced. A book you already have is reused."

![The import preview for the lean file: Saved by Speculate 1.1.0, 63.8 MB, and a table of what will be new, with 57 book files not in the archive.](images/project-files-import-preview.webp)

A few seconds later the project was in the library. On **Sources** every row read **Missing file** and the **Needs attention** filter showed 57, exactly as the preview promised. The embedded passages were still there, because the databases carry their own passage text.

![Sources after importing the lean file: every source says Missing file, and Needs attention shows 57.](images/project-files-sources-missing.webp)

![The import running: the dialog's progress, then the Projects screen with the new project.](images/project-files-import-anim.webp)

To put a book back, select it and choose **Relink…** ([Sources and importing](/wiki/sources)).

Importing the same file again changes nothing. The preview says "This project is already in your library. Importing it again adds nothing." and the button reads **Open existing project**.

![The import dialog on a second try: This project is already in your library, with Open existing project.](images/project-files-import-again.webp)

Some rules make it safe to try:

- Books you already have are reused, tags are merged by name, and nothing in your library is overwritten.
- A damaged file, or one saved by a newer Speculate, is refused in plain words. A failed import changes nothing.
- If a database was embedded with a model that is missing, the preview says so. You can still open the map, regions, groups and compositions; only new searches need the model. See [Databases and embedding](/wiki/databases).

Project files say which version of Speculate saved them. The format is open: it is documented in Speculate's source as `docs/project-archive-format.md`.

## Zines in projects

A zine can belong to a project. In **Zines**, the detail panel has a **Projects** section with **Add to project**, the right-click menu has **Add to project…**, and a selection of zines has **Add all to project**. A zine in a project travels in the project file with its pictures and comes back when the file is imported.
