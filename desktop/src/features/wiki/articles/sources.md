---
title: Sources and importing
section: Library
order: 5
summary: Bring EPUB, Word, Markdown, PDF and text files in, preview their passages, edit details and relink moved files.
---

A source is one text you have imported: a book or a text file. Open **Sources** from the sidebar or press [[Mod+1]]. Each row shows the title, author, tags, whether the file is **Ready**, how many databases use it, the file's name and size, and an **Embed…** button (it reads **Embedded** once a database has it).

## What you can import

- **EPUB** books.
- **DOCX** Word documents.
- **MD** Markdown files.
- **TXT** plain text files.
- **PDF** files that contain real text. Scanned pages are images and are not read; there is no OCR.

MOBI is not supported. If you try one, Speculate suggests converting it to EPUB first, for example with Calibre.

## How to import

- Choose **Import** on the Sources screen, or press [[Mod+I]] from anywhere.
- Or drop files onto the app window.
- Importing a **folder** creates a [collection](/wiki/collections) from it. Subfolders are included.

The **Import source texts** sheet has **Choose files** and **Choose folder** buttons and a box where you can type a path. Files are never copied or changed: Speculate remembers where each one is.

### Example 1: a folder with two copies of each book

The question: I have a folder of Jules Verne with each book twice, as EPUB and as TXT. Will I get every book twice? I chose the folder and the sheet answered before anything was imported: "4 files, subfolders included: 2 EPUB, 2 TXT. 2 books look like the same book in two formats (the same name in the same folder)."

Under **When a book is in both formats, import** it offers **Prefer EPUB (2)**, **Prefer TXT (2)** and **Both (4)**, with a reminder that EPUB files carry their own title and author while TXT files take their title from the file name. A TXT file that has no author can take its subfolder's name as the author.

![The import sheet with the Jules Verne folder chosen: 4 files, 2 books in two formats, and the three choices Prefer EPUB, Prefer TXT and Both.](images/sources-import-folder-sheet.webp)

I kept **Prefer EPUB** and imported. The Sources screen went from 57 to 59, two books, not four. Speculate made a collection called "Jules Verne" holding both.

A sheet then opens, **Review imported texts**: "Fix the detected title and authors here. Changes save as you go." Each book is listed with its detected title, author, format and size. The EPUB's own title for the second book was lower case ("From the Earth to the moon; and, round the moon"), exactly as its publisher typed it, and this is the place to tidy that. Below the list, **Add to collection** offers "Do not add to a collection", each of your collections and **New collection…**, and a box **Embed these texts into a database next** takes you straight on to [Databases and embedding](/wiki/databases). **Done** finishes.

![The Review imported texts sheet after the folder import: the two Verne books marked Imported, an Add to collection menu and an Embed these texts into a database next box.](images/sources-after-folder-import.webp)

### Example 2: one book, and a collection to put it in

I then imported a single file, Bellamy's *Equality*, with **Choose files**. The review sheet offers the collections again, with **New collection…** at the bottom, which asks for a name.

![The Add to collection menu in the review sheet: Do not add to a collection, three collections and New collection….](images/sources-review-collection-options.webp)

### Example 3: poems as Markdown

Four poems by Amy Levy, one `.md` file each, came in as sources in one go. Speculate read each title from its `# Title` line and the poet from the italic line under it, so the review sheet already says "Amy Levy" four times. A Markdown source reads an italic line right under its title (`*Poet*` or `_by Poet_`) as the author, as a Markdown text always did, instead of keeping it as a passage.

![The review sheet with four Markdown poems by Amy Levy, each Imported with its author detected, and a New collection field.](images/sources-review-new-collection.webp)

One of the four, *Ballade of an Omnibus*, is also in the sample. Speculate matches files, not titles, so it imported it again as a second source with the same name. Check for doubles before you embed.

### What is left out of a book

Every format goes through one cleanup step before its text is cut into passages. It leaves out front matter (title, copyright and publisher pages), author pages and advertisements, and passages shorter than 8 words. For Project Gutenberg books it also leaves out the licence, the credit lines ("Produced by ..."), a transcriber's note and the licence's terms. Nothing is deleted from the text you read: the cleanup only decides what is **not embedded**, and each thing left out is recorded with a reason. A very long paragraph is split at sentence ends instead of being refused.

You can see what was left out, and put any of it back, in **Preview passages…**. See [Previewing passages](/wiki/passage-preview).

## Working with sources

Select a source to see its details on the right: the file's path, size and when it was imported, **Relink…**, **Preview passages…**, tags, **Metadata**, the collections, databases and projects it belongs to, and **Embed…** and **Delete**. Use **Preview passages…** to read the book as it will be embedded and leave out what is not the story; the choices are saved with the source. You can edit the title, authors, tags and other metadata. Tags come from one shared list: see [Tags and Trash](/wiki/tags-and-trash).

Every tag of a source shows under its title, in the list and on its card. The list can be filtered, sorted and searched, and the search looks at metadata values too. Use Enter to open the selected row, F2 to rename it and Delete to move it to the Trash. [[Ctrl+A]] selects every row, and [[Ctrl+Z]] right after a delete takes it back.

### Editing metadata for many sources

Select two or more sources and choose **Edit metadata**. The window lists the fields already on those sources: type a value to set it on all of them, or use the bin to remove the field from all. **Add a field** adds a new one. The field and value boxes suggest what is already in use, and the window points out a respelling ("U.K." when "UK" is used) so the Observe charts do not split one group in two. Only sources that actually change are saved.

Where the sources disagree, the box shows what is there instead of a value. I selected *A Journey to the Centre of the Earth* and *Equality*: *decade* read "Mixed (1860s, 1890s)", *original_language* "Mixed (French, English)" and *form* "novel (unchanged)". Leave a field alone and it stays as it is.

![Edit metadata for two sources: fields such as decade and country show Mixed with their values, form shows novel (unchanged), and an Add a field area sits below.](images/sources-edit-metadata.webp)

### Importing details from a CSV file

Choose **Import details…** on the Sources screen to fill in details for many sources at once, for example from a catalog with decade, gender, country and genre columns. Pick the file with **Choose CSV file**, or type its path. Each row is matched to sources by file path (a column named `epub`, `txt`, `pdf` or `path`, relative to wherever your folder lives) and then by title and author. A row whose path names both the EPUB and the TXT copy fills in both.

The sheet shows how many rows matched and lists the rows that matched nothing before anything is written. Every column except the path columns, `title` and `author` becomes a detail. Two boxes are ticked to begin with: **Also set each title and author from the file** and **Replace details that already have a value**. Untick the second if you only want to fill gaps.

### Example 4: a catalog for the sample

My catalog for these books is a CSV with 43 rows. I pointed the sheet at it. It said "24 rows of 43 matched 24 source texts", every book of mine that the catalog knew, and listed what would be written: year, decade, gender, country, region, original_language, genre, subgenre, form, source and licence. The other 19 rows were for books I had not imported ("Row 26: The Tree of Life · C. L. Moore" and so on), and the sheet said "Import the missing files first, then run this again."

![The Import details from CSV sheet: 24 rows of 43 matched 24 source texts, two ticked options, and a preview of A Martian Odyssey, A Princess of Mars and other books with their year, decade, gender and country.](images/sources-csv-sheet.webp)

After **Write details**, the details of *Twenty Thousand Leagues under the Sea* read year 1870, decade 1870s, gender male, country France, region Europe, original language French, subgenre Scientific romance and form novel, then its licence, the web address of its source and genre Science fiction. Under **Metadata** each field is a row: the name on the left, an editable box on the right and a cross to remove it, with an empty **Field** and **Value** pair and **Add** at the bottom for a new one. The boxes are narrow, so a long value such as the licence or the web address is cut off in the box; click in it to see the rest.

![A source's details after the CSV import: the Metadata rows year, decade, gender, country, region, original_language, subgenre, form, licence, source and genre, each with its value and a remove cross.](images/sources-detail-metadata.webp)

### If a file moves

If a source file is moved, renamed or changed, Speculate flags it **Missing file** and counts it under **Needs attention**. Select it and the details say "The file was not found at its original location. Databases built from it keep working." with **Relink…** and **Check again**. Choose **Relink…**, point it at the file's new place and the notice reads "Linked to the new file". Troubleshooting has a worked case: [A source is flagged](/wiki/troubleshooting).

## Embedding

Select one or more sources and choose **Embed** to put them into a new database or add them to an existing one. This needs Ollama. See [Databases and embedding](/wiki/databases).
