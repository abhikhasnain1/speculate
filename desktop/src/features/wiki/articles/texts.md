---
title: Texts
section: Library
order: 9
summary: Your own writing and texts you want to edit, kept as variants.
---

Texts are the writing you work on: your own pieces and imported texts you want to change. Open **Texts** from the sidebar or press [[Mod+4]]. **New text** creates an empty one. The header says how many you have ("36 texts you can edit. Originals stay untouched.") and each row shows whether the text is **Original** or has variants, and where it came from: **Created here**, or the file's name for a text brought in from a file.

## Bringing texts in

**New text** has three ways in:

- **Paste or type**: **Create** closes the sheet, **Create and add another** keeps it open for the next one.
- **From files**: TXT, Markdown and Word (.docx) files, and EPUB or text PDF. The file picker has an "All files" choice.
- **From folder**: every TXT, Markdown and Word file in a folder and its subfolders becomes a text. The sheet first says how many files it found and how many it would skip, and afterwards what was added, what was already there and what failed. Books (EPUB and PDF) belong in [Sources](/wiki/sources).

A **Markdown** file is read as a poem: the first `# Title` line is the title, an italic line right after it (`*Poet*`) is the poet, and everything after that is the text. Lines, blank lines between stanzas and indentation are kept exactly as written. A Word file keeps its lines and stanzas the same way.

### Example 1: write one

I typed a short poem of my own into **Paste or type**. The sheet has a **Title** box (it shows "Untitled"), an **Authors** box ("Names separated by commas") and the text box, which says "Leave empty to start a blank text." I gave it a title, my name and two stanzas, and the **Create** button woke up.

![The New text sheet on Paste or type with a title, an author and two stanzas of a poem typed in.](images/texts-new-paste.webp)

**Create** put it in the list as an Original, "Created here". Its details say "171 characters · 1 page", **Open in Compose**, and under **Variants (0)** an **Original** marked "Read-only" with the note "No variants yet. Open the text and press Compose to start one."

![The details of the new text: 171 characters, Open in Compose, Variants (0) with the read-only Original, and TXT, Markdown and PDF export buttons.](images/texts-detail-own.webp)

### Example 2: a folder of poems

Four poems by Amy Levy sat in one folder as Markdown files. I chose **From folder** and the folder. The sheet read "4 files found: 4 to add" and listed each title with its poet, taken from the italic line, before I committed. **Create 4 texts** made them; the list says which file each came from ("1889 - A London Plane-Tree.md"). Files already added from the same place are skipped, so running it again is safe.

![The New text sheet on From folder: 4 files found, 4 to add, with each poem's title and Amy Levy as its poet.](images/texts-new-folder.webp)

A tip: *Ballade of an Omnibus* is in the sample already, so the list now holds it twice. Texts do not check for the same title, only for the same file.

Texts have the same **Metadata** panel as sources (poet, decade, gender, country and any field you add), and the list search looks in the values. A text without any says "No metadata yet. Fields are stamped onto every passage when embedded."

## Originals and variants

The original of a text is never modified. Your changes live in **variants**. A variant is a version of the text with its edits and word replacements. A variant is tied to one [group](/wiki/groups) when you make its first word swap. Using a different group starts a new variant.

### Example 3: the variants of a sample poem

Select Poe's *A Dream Within a Dream* in the sample. The list says "2 variants" and its details list **Variants (2)**, because I had pressed **New variant**:

- **Original**, read-only.
- **After the end of the world**, "Group: The last person alive · 4 changes", the sample's reworking.
- **Variant 2**, "No paragraph group yet · 0 changes", the empty one I just made. It stays tied to no group until I make its first swap in Compose.

Each variant has a row of small icon buttons: open, copy, undo and delete.

![The details of A Dream Within a Dream: the read-only Original, the variant After the end of the world tied to the group The last person alive, and a new empty Variant 2.](images/texts-detail-variant.webp)

## What you can do

- **Open in Compose** goes to the editor. See [Compose](/wiki/compose).
- **Add to zine…** is in Compose: it starts a zine page from a variant. See [Zines](/wiki/zines).
- **Export** has **TXT**, **Markdown** and **PDF** buttons in the details. PDF makes a reader zine from the text (a new zine, and a variant if it has none) and opens its export dialog.
- Rename, tag, assign to a project or move to the Trash from the list like any other library item. A text in a project travels in its [project file](/wiki/project-files), with every variant and effect.

Compose refuses texts longer than 100,000 characters.
