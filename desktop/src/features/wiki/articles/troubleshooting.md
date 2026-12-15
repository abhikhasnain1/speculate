---
title: Troubleshooting
section: Reference
order: 20
summary: The engine banner, Ollama problems, missing files and where the logs are.
---

## "The engine is not running"

A banner across the top means the part of Speculate that holds your library has stopped. Your data is safe. Choose **Restart engine** in the banner. You can also run "Restart engine" from the command palette. If it keeps stopping, open the logs (see below).

To see what it looks like I stopped the engine process by hand while Speculate was open. Within a few seconds the banner appeared over every screen: "The engine is not running. The local engine stopped. Restart the engine to recover your last draft." with **Restart engine** at the right. I chose **Restart engine**, waited a few seconds, and the banner went away and the library worked again.

![The engine banner: an amber bar across the top reading The engine is not running, with a Restart engine button, over the Databases screen.](images/troubleshooting-engine-banner.webp)

The sentence and the button agree: the banner says to restart the engine, and the button restarts only the engine, which is all it takes.

## Ollama is not running

Building a database needs Ollama, and a search that has to read your question may need it too.

- Speculate says "Ollama isn't running" once, with a **Check again** button, instead of repeating it on every screen. Start Ollama and choose **Check again**.
- Check that Ollama is running, then open **Settings, Models** and choose **Test connection**. When all is well the page says "Ollama is running", shows its address (`http://127.0.0.1:11434`) and lists each embedding model with its dimensions and **Installed** beside the ones you have.
- If your model shows as not installed, run `ollama pull nomic-embed-text` in a terminal. In the picture below `mxbai-embed-large` is not installed, and the page says "The required local embedding model mxbai-embed-large:latest is not installed." That is harmless unless you want to build with that model.
- If a search fails with a model error, Observe offers an **Open Settings** button that goes to the same page.

![Settings, Models with Ollama running: nomic-embed-text installed, mxbai-embed-large not installed, and a How to install Ollama button.](images/troubleshooting-models.webp)

Importing sources, Texts, Compose and Zines do not need Ollama. See [Databases and embedding](/wiki/databases).

## "Getting ready…" on Open the sample

Right after Speculate starts, its engine needs a moment. The **Open the sample** button reads **Getting ready…** and waits instead of failing. If it stays that way, see "The engine is not running" above. A build of Speculate that does not include the sample says so and keeps the button off. See [The sample project](/wiki/sample-project).

## A project file will not import

- **"Damaged"** or **"saved by a newer Speculate"**: Speculate refuses the file and changes nothing. Update Speculate for a file from a newer version; ask for a fresh copy of a damaged one.
- **A model is missing**: the preview says so. You can still open the map, regions, groups and compositions; only new searches need the model. See [Databases and embedding](/wiki/databases).
- **Sources show as missing** after an import: the file was exported without the book files. Relink them on **Sources**, or ask for an export with **Include the book files**.

See [Project files](/wiki/project-files).

## Theme words say the word list is not ready

The first time you use **Theme words** on a database, Speculate has to prepare the library's words, which needs Ollama and the embedding model and takes a few minutes. The panel gives an estimate before it starts. See [Theme words and labels](/wiki/theme-words-and-labels).

## An embedding job failed

The job's row says which book it stopped at and why, in plain words, for example "Embedding “Little Brother” failed: Speculate could not reach Ollama." What to do depends on the reason:

- **Could not reach Ollama**: start Ollama, then choose **Retry** on the database. Retry carries on with the books that are left and keeps the ones already embedded.
- **A passage is longer than the model can read**: Speculate splits long paragraphs at sentence ends before embedding, so this should not happen. If it does, the message names the passage and the book; please report it.
- **The model is not installed or changed**: see "Ollama is not running" above.
- **The file moved or changed**: relink it on **Sources**, then retry.

Removing the book from the collection and retrying also works while you sort it out.

## A source is flagged

The file moved, was renamed or changed. Open **Sources** and choose **Relink**. See [Sources and importing](/wiki/sources).

### Example: 57 missing files, one relinked

I imported the lean project file from [Project files](/wiki/project-files) into a clean library, so no book file came with it. **Sources** now showed **Needs attention 57**, and every row carried a red **Missing file** tag, while still saying "in 1 database" and **Embedded**. The embedded passages work without the file; the file is only needed to preview passages again or to embed more.

I selected *Herland*. The details say "The file was not found at its original location. Databases built from it keep working." with **Relink…** and **Check again**.

![The details of Herland with a red notice: The file was not found at its original location, Relink and Check again.](images/troubleshooting-missing-file-detail.webp)

**Relink…** opens a small dialog, "Point this source at the file's new location. The original is never copied or changed." It has a box for the path (it starts with the old one) and **Choose file**. I chose the book's EPUB from another folder and pressed **Relink**.

![The Relink Herland dialog with the new file path in the box, Choose file, Cancel and Relink.](images/troubleshooting-relink-dialog.webp)

A notice said "Linked to the new file", the tag turned to **Ready**, the path in the details changed to the new folder, and **Needs attention** went from 57 to 56.

![After relinking: Herland is Ready, its path points at the new folder, a notice reads Linked to the new file, and Needs attention shows 56.](images/troubleshooting-relinked.webp)

If you moved the file back, **Check again** looks once more without choosing anything.

## A file was refused: MOBI

MOBI files are not supported. Convert the book to EPUB first, for example with Calibre, then import that. See [Sources and importing](/wiki/sources).

## A PDF imported with no text

The PDF is probably a scan. Speculate reads text-based PDFs only and has no OCR.

## Windows warns about an unknown publisher

The build is not signed. That is expected for now.

## Where the logs are

**Settings, Data** has an option to open the logs folder, and **Settings, About** has **Open logs**. **Copy diagnostics** in About puts version details on the clipboard, which helps when reporting a problem.

## Getting a clean start on the welcome page

From the command palette, "Show the welcome intro" shows the first-run page again, and so does **Settings, About, Show the welcome intro again**. It does not change your data.
