---
title: Databases and embedding
section: Library
order: 7
summary: Turn sources into a searchable database, choose build options, and see what Ollama is needed for.
---

A database is what Observe searches. It is built from sources by **embedding**: each passage is turned into a list of numbers that captures roughly what it means, so Speculate can find passages that are close in meaning rather than just sharing words. Open **Databases** from the sidebar or press [[Mod+3]].

The list shows each database with its collection, its status (**Ready**, **Out of date**, a percentage while it embeds), its model and an **Open** button. Select one and the details give its model, passage size, dimensions (768 for the default model), build options, how many passages and texts it holds, when it was made and which source texts are in it. **Open in Observe** goes to the map; **Rebuild with these options…** is below.

![The Databases screen with the Mars database selected: Ready, nomic-embed-text, 2,351 passages from 2 texts, with Open in Observe and Rebuild with these options.](images/databases-mars-detail.webp)

## Ollama is required to embed

Embedding is done by [Ollama](https://ollama.com), a free program that runs language models on your computer. You need it only to build databases and to read a new search. Everything else in Speculate works without it.

1. Install Ollama from ollama.com.
2. Open a terminal and run `ollama pull nomic-embed-text`.
3. Leave Ollama running.
4. In Speculate, open **Settings, Models** and choose **Test connection**. You should see "Ollama is running" and your model marked Installed.

Settings, Models also has a "How to install Ollama" button with the same steps. It lists the embedding models Speculate knows (`nomic-embed-text` and `mxbai-embed-large`) with the dimensions of each and a note when one is not installed.

![Settings, Models: Ollama is running, with nomic-embed-text installed and mxbai-embed-large not.](images/troubleshooting-models.webp)

## Building a database

1. Select sources (or a collection) and choose **Embed…**. The same action has the same name on Sources, Collections and Databases.
2. Name the database and pick an embedding model.
3. Choose how to cut the text into passages: by paragraph, or in windows of 1 to 50 sentences. **Preview the passages…** shows exactly what the cut will give and lets you leave out what is not the story. See [Previewing passages](/wiki/passage-preview).
4. Under **Build options**, choose whether to hide names or embed for clustering (see below). Both are off unless you switch them on.
5. Start the job. Progress shows in the **Jobs** panel, so you can keep working.

The sheet counts three steps (**Texts**, **Model and passages**, **Review**). When you start from a collection, the first two share one page. The last step estimates the passages from the extracted text of each source, so the number follows what is actually read, not how big the files are (EPUB files carry images and markup). A paragraph longer than the model can read is split at sentence ends, never cut off. Whatever you left out in the preview is left out here too.

If the sheet says no embedding models were found, Ollama is not running or the model is not installed. See [Troubleshooting](/wiki/troubleshooting).

### Example 1: Mars, from collection to search

The question: how do two books about Mars write about fighting in the air? I made a **Mars** collection of two books from the sample, _A Princess of Mars_ and _Edison's Conquest of Mars_ ([Collections](/wiki/collections)), and chose **Embed…**.

The first page asks for a name (it suggests the collection's), the model (`nomic-embed-text:latest · 768-dim`), the passage size (**Paragraphs** or **Sentence windows**) and the two build options.

![The Embed texts sheet: a collection becomes its own database, with a name, the model, passage size and the two build options Hide names and Also embed for clustering.](images/databases-embed-step1.webp)

The review page shows what will happen: "Collection 'Mars' (2 texts)", the destination, the model, the passage size, "Build options: Standard" and the estimate: "2,351 passages from 130,953 words, leaving out 117 front matter, licence or very short passages". Model status says **Ready**. Choose **Embed**.

![The Review page: Texts, Destination, Model, Passage size, Build options and Estimate, with Embed at the bottom.](images/databases-embed-step2.webp)

The sheet closes and the database appears on **Databases** with a percentage; the same job runs in **Jobs**. The two books, about 131,000 words, were done in well under a minute.

![The embedding job: the new Mars database with a percentage while it runs, and the Jobs panel reading Embedding Mars, Running, one book of two done.](images/databases-embed-progress-anim.webp)

Then **Open in Observe**. I wrote *a battle in the sky* and pressed Enter. The best passage, 0.622, is from _A Princess of Mars_: the twin cities of Helium send out their ships and "the first real air battle I had ever witnessed" begins. The second, 0.619, is from the other book, the Martians supposing the narrator's ships "annihilated in the recent battle among the clouds". The ten results alternate between the two books' fleets, and the map lights them where they sit.

![Observe on the Mars database after searching "a battle in the sky": ten numbered points on the map, the first passages from A Princess of Mars and Edison's Conquest of Mars.](images/databases-mars-search.webp)

## Build options

Two switches under **Build options** change how a database is built. Neither is ever the default, and each says what it costs.

- **Hide names.** Before embedding, names of people, places and groups are replaced with neutral words ("someone", "a place"). The map then groups passages less by who and where. It is off unless you choose it, because people and places can be themes too. Passages always show their real text.
- **Also embed for clustering.** Speculate embeds every passage a second time with the model's clustering instruction (the vectors Speculate calls **clustering vectors**). The map and its regions are arranged from these vectors; searches keep using the usual ones. It takes about twice as long and twice the disk space. A model without a clustering instruction cannot offer it, and the switch says so.

Both options are about the same question as **Group by theme** on the map, which sets each book's flavour aside without rebuilding anything ([Observe](/wiki/observe)). Try that first; build with these options when you want the vectors themselves to carry it.

### Rebuild with these options

To apply either option to a database you already have, select it on **Databases** and choose **Rebuild with these options…**. The panel shows what the database was built with ("Built with: Standard"). Change an option, and **Rebuild** becomes available (until then it says "Change an option first"). Passages and saved groups stay exactly as they are, and if the rebuild fails or is cancelled, nothing changes.

![The Rebuild with these options panel for the Poems database: built with Standard, with the Hide names and Also embed for clustering switches, both off.](images/databases-rebuild-options.webp)

### Example 2: hide the names in the poems

The sample's **Poems** database has 133 passages from 36 poems. I switched on **Hide names**. The panel then says what will happen: "Every passage is embedded again, for searches. The map and its regions are arranged again afterwards, which takes a moment. Passages and saved groups stay exactly as they are."

![The same panel with Hide names switched on: the Rebuild button is now available and the panel lists what will be done again.](images/databases-rebuild-hide-names.webp)

The rebuild of the 133 passages took about fifteen seconds. Afterwards the list shows a **Names hidden** badge next to the database, and its details read "Build options: Names hidden". Everything else, including the passage count, is the same.

![The Databases screen after the rebuild: the Poems database with a Names hidden badge and Build options: Names hidden.](images/databases-rebuilt.webp)

The options a database was built with are saved in its [project file](/wiki/project-files).

## Keeping a database current

A database made from a collection is a snapshot. When the collection gains new sources, the database shows as out of date and **Embed changes** adds only the new ones.

![The Databases screen with the Mars database Out of date: a notice says "The collection changed since embedding: 1 new text waiting" with Embed changes.](images/databases-out-of-date.webp)

### Example 3: a third book

After adding *The War of the Worlds* to the Mars collection ([Collections](/wiki/collections)) the database was marked **Out of date** and the details said "The collection changed since embedding: 1 new text waiting." **Embed changes** embedded the one book, taking the database from 2,351 to 3,156 passages without touching the other two. (While it runs, the row says "Embedding 0%" and the details "embedding The War of the Worlds: 0 of 1", with **Cancel embedding**.)

Then I asked the grown database for *the Martians' fighting machines*. The best passage, 0.777, is still from _Edison's Conquest of Mars_ ("those machines bear the marks of the lightning of the Martians"), but the next four are from the new book, among them the narrator and the curate coming upon "the fighting-machine we had seen before".

![Observe on the grown Mars database searching for "the Martians' fighting machines": the first result from Edison's Conquest of Mars, the next ones from The War of the Worlds.](images/databases-mars-search-2.webp)

Next: [Observe](/wiki/observe).
