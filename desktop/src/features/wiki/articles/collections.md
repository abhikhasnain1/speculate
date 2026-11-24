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

### Example 1: the collection a folder made

When I imported a folder of Jules Verne, the Collections screen gained **Jules Verne**: "2 texts · A Journey to the Centre of the Earth, From the Earth to the Moon; and, Round the Moon". Its details list the texts, each with a cross to take it out, and say "No database has been built from this collection yet." with **Embed…** and **Open in Sources** beside the name.

![The Jules Verne collection selected: its two texts, Add sources…, and No database has been built from this collection yet.](images/collections-verne-detail.webp)

Two collections come with the sample: **Poems, 1609 to 1923** (36 poems, 18 by women and 18 by men) and **Science fiction, 1666 to 1935** (21 books, nine of them by women, from *The Blazing World* in 1666 to *Pygmalion's Spectacles* in 1935). Both say **Ready**.

## Collections and databases

You can embed a whole collection into one database. Once you have, that database is a **frozen snapshot** of the collection as it was then.

If you add sources to the collection afterwards, its database is marked **out of date**. Choose **Embed changes** on the database to add only the new members, without redoing the old ones. See [Databases and embedding](/wiki/databases).

### Example 2: adding a book to a collection that has a database

I embedded the Verne collection (3,966 passages from two books) and then chose **Add sources…** in its details. The picker lists every source with a tick box and a search; **Import from disk…** at the bottom brings in more. I searched "Twenty Thousand", ticked Verne's *Twenty Thousand Leagues under the Sea* and chose **Add selected**.

![The Add source texts picker: a search box, a long list of sources with tick boxes, and Import from disk….](images/collections-add-sources.webp)

At once the collection said "3 texts" and a yellow **Out of date** tag appeared on it, with **Embed changes** beside the database it feeds. Nothing had been embedded yet: the collection moves on, the database stays as it was.

![The Verne collection after adding a third book: 3 texts, Out of date, and the database below it with Embed changes.](images/collections-out-of-date.webp)

**Embed changes** embedded just the new book. The database grew from 3,966 passages to 5,862, and the first two books were not touched. It took well under a minute.

![Embed changes running on the Verne database: a progress line reads "embedding Twenty Thousand Leagues under the Sea", then the database is Ready again.](images/collections-embed-changes-anim.webp)

A search in the grown database for *a monster of the deep sea* put Verne's journey into the Earth's interior first (passage 1, "Monsters of the deep were side by side with the mighty elephantine shepherd") and *Twenty Thousand Leagues* second and third. See [Databases and embedding](/wiki/databases).
