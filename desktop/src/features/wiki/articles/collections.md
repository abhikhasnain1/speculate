---
title: Collections
section: Library
order: 6
summary: Named sets of sources, and how a collection becomes a frozen snapshot.
---

A collection is a named set of sources, such as "Gothic novels". Open **Collections** from the sidebar or press [[Mod+2]]. Each row says how many texts it holds and shows the databases made from it with their status.

## Making one

- Importing a folder creates a collection automatically, named after the folder.
- The review sheet after an import can add the new sources to a collection, or start a new one. See [Sources and importing](/wiki/sources).
- Or choose **New collection** on the Collections screen, name it, and add sources with **Add sources…** in its details.
- Choose **Embed…** on a collection (or in its details) to build a database from it.

### Example 1: a collection of Mars books

I chose **New collection**, called it "Mars" and, in its details, used **Add sources…** to add *A Princess of Mars* and *Edison's Conquest of Mars*. The Collections screen now lists **Mars**: "2 texts · A Princess of Mars, Edison's Conquest of Mars". Its details list the texts, each with a cross to take it out, and say "No database has been built from this collection yet." with **Open in Sources** and **Embed…** beside the name.

![The Mars collection selected: its two texts, Add sources…, and No database has been built from this collection yet.](images/collections-mars-detail.webp)

Two collections come with the sample: **Poems, 1609 to 1923** (36 poems, 18 by women and 18 by men) and **Science fiction, 1666 to 1935** (21 books, nine of them by women, from *The Blazing World* in 1666 to *Pygmalion's Spectacles* in 1935). Both say **Ready**.

## Collections and databases

You can embed a whole collection into one database. Once you have, that database is a **frozen snapshot** of the collection as it was then.

If you add sources to the collection afterwards, its database is marked **out of date**. Choose **Embed changes** on the database to add only the new members, without redoing the old ones. See [Databases and embedding](/wiki/databases).

### Example 2: adding a book to a collection that has a database

I embedded the Mars collection (2,351 passages from two books) and then chose **Add sources…** in its details. The picker lists every source that is not in the collection yet, with a tick box and a search; **Import from disk…** at the bottom brings in more. I searched "War of the Worlds", ticked H. G. Wells's *The War of the Worlds* and chose **Add selected**.

![The Add source texts picker: a search box, a long list of sources with tick boxes, and Import from disk….](images/collections-add-sources.webp)

At once the collection said "3 texts" and an amber **Out of date** tag appeared on it, with **Embed changes** beside the database it feeds. Nothing had been embedded yet: the collection moves on, the database stays as it was.

![The Mars collection after adding a third book: 3 texts, Out of date, and the database below it with Embed changes.](images/collections-out-of-date.webp)

**Embed changes** embedded just the new book. The database grew from 2,351 passages to 3,156, and the first two books were not touched. It took well under a minute.

![Embed changes running on the Mars database: the job waits in the queue, a progress line reads "embedding The War of the Worlds", then the database is Ready again with 3,156 passages.](images/collections-embed-changes-anim.webp)

The grown database can be searched straight away, with all three books on its map. See [Databases and embedding](/wiki/databases).
