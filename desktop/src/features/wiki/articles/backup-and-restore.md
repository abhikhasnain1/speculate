---
title: Backup and restore
section: Housekeeping
order: 18
summary: Back your library up to one .zip file and restore it.
---

Open **Settings, Data**. It shows where your data folder is, how big it is, and lets you back it up or restore it.

![Settings, Data: the library data folder with its size, Back up to .zip, Restore from .zip and the logs folder.](images/backup-settings-data.webp)

The page reads, for example, "155 MB in 113 files. Schema version 12." **Show in Explorer** opens the folder, and a second **Show in Explorer** opens the logs folder.

## Back up

Choose **Back up to .zip** and pick where to save it. You get one file with your whole library and the data version: texts, variants, zines, groups, vectors and the trash. The source files you imported are not in it, because Speculate reads them from where they are. Books that arrived inside a project file, such as the sample's, were copied into the data folder when the project came in, so those are in the backup. Keep your own original files as well.

While it works the button turns into a spinner (its label, "Backing up…", is there for screen readers; on screen only the spinner shows), and a second click is refused. Then a notice says "Backup saved" with the size and the number of files ("124 MB, 113 files. Source files imported from your own folders stay where they are and are not in the backup."). It takes a few seconds for a library of this size, so wait for the notice.

![Back up to .zip: the button shows a spinner while the backup is written, then a "Backup saved" notice appears on the Data page.](images/backup-back-up-anim.webp)

### Example 1: a backup of a working library

I backed up the library I had been using for these pages: the sample, some books and poems imported from my own folders (two Jules Verne books, Bellamy's *Equality* and four Amy Levy poems), a poem of my own and a few tags. The `.zip` came to 130 MB, which the notice shows as 124 MB (it counts in units of 1,048,576 bytes), for 155 MB of data. Opening it showed what a backup holds: the database file (25 MB), the vectors (56 MB), the maps and regions (7 MB), the prepared theme words (44 MB), the zines' pictures (11 MB) and a folder called `imported` with 57 book files (20 MB).

That last folder needs explaining. The 57 files are the sample's books, which Speculate copied into its own data folder when it imported the sample's project file, so they travel in the backup. The Verne books and the poems I imported from their own folders are different: Speculate reads those in place, as it always does, so they were not in the backup. A backup holds only the files that live in the data folder.

## Restore

1. Choose **Restore from .zip** and pick a backup.
2. Speculate checks the archive before touching anything. It refuses a backup made by a newer version of Speculate.
3. A dialog, **Restore this backup?**, says when the backup was made and how big it is, and: "Your current library is not deleted: it is moved next to the data folder with 'before-restore' in its name, so you can bring it back."
4. Choose **Replace my library**. Speculate swaps in the backup and keeps your previous data in a folder next to it, named `data-v2.before-restore-` followed by the date and time.

![The Restore this backup dialog: Made and Size, a note that the current library is moved aside, and Replace my library.](images/backup-restore-confirm.webp)

Delete that folder yourself once you are sure you do not need it. When it is done you land back on the Welcome screen, and a notice says "Library restored. Your previous library was kept in" followed by the folder's path.

![After a restore: the Welcome back screen with the databases of the restored library under Continue.](images/backup-restored.webp)

### Example 2: undo a mistake

With the backup made, I opened **Texts**, moved *A Birthday* to the Trash and emptied the trash, so the poem was gone for good and Texts read "40 texts". Then I chose **Restore from .zip**, picked the backup, and confirmed. Seconds later the library was back as it had been: Texts read "41 texts" and *A Birthday* was in the list. The library I had just left, with its 40 texts, sat in a folder called `data-v2.before-restore-` plus the time. I could have restored that too.

> Make a backup before you open your data with a new version of Speculate. Some versions upgrade the data format, and an older version of Speculate can no longer open data that a newer one has upgraded. That happened with 0.10.0 and again with 0.11.0.

## Backup or project file?

A backup is everything in your library, for your own safety. A [project file](/wiki/project-files) is one line of work, packaged to open on another computer or to share. Use a backup to protect your library and a project file to move or share a project.
