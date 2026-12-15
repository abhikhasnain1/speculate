---
title: The sample project
section: Start here
order: 2
summary: A ready-made project to explore before you import anything, and what is inside it.
---

**What's in a Sci-Fi Poem** is a sample project that comes with Speculate. It exists so you can see a finished map, some reworked poems and zines before you bring in books of your own.

The question it asks is the one Speculate was built around: what happens to a poem when you rework it with words from science fiction?

## What is in it

- 21 public-domain science fiction books, from 1666 to 1935, as [Sources](/wiki/sources).
- 36 poems from 1609 to 1923, as [Texts](/wiki/texts). The poems are also sources, so the Sources screen counts 57.
- Two [databases](/wiki/databases): **Science fiction, 1666 to 1935** (17,944 passages) and **Poems, 1609 to 1923** (133 passages), each with its map and regions already worked out.
- Four saved [groups](/wiki/groups): "First contact: a stranger from another world", "Stars and the night sky", "The last person alive" and "Utopias: a society with no want", each of 40 passages.
- A saved theme, **Machines and apparatus**, for [Theme words](/wiki/theme-words-and-labels). Its word list comes prepared, so it opens at once.
- Reworked poems in [Compose](/wiki/compose), and ten zines, among them **The Machine Tyger**, laid out from one of the poems.

## Opening it

On the Welcome screen, choose **Open the sample** on the **What's in a Sci-Fi Poem** card.

![Open the sample: the progress dialog while the project is imported, then the map opening in Observe.](images/sample-project-open-anim.webp)

Speculate imports the sample the same way it imports any [project file](/wiki/project-files). A dialog and **Jobs** show the progress, which takes a few seconds. When it is done the project becomes your active project, a notice says "Added 57 sources, 36 texts, 2 databases, 4 groups, 10 zines, 2 collections", and the map opens in Observe.

![Observe on the sample, showing the 17,944 passages of the books database as one grey map, with the four saved groups listed on the right.](images/sample-project-opened.webp)

- If you already have the sample, **Open the sample** just opens that project. Nothing is imported twice.
- Right after the app starts, while it is still starting its engine, the button reads **Getting ready…** and waits instead of failing.
- A build of Speculate that does not include the sample says so, and the button stays off.

## A short tour

Four stops, each a different question put to the same library.

### 1. Where do the saved groups come from?

Open **Groups** and select **Stars and the night sky**. The details say how it was made: the query *the stars at night, the black sky and the cold distance between worlds*, the database it was run on, and the first passages it holds. A group is just a saved set of search results. Its first passages come from *The House on the Borderland* and *The War of the Worlds*. **Open in Observe** puts them back on the map; **Open in Compose** offers them as swap words.

![Groups: Stars and the night sky selected, showing its query, database and first passages.](images/sample-project-groups.webp)

### 2. Which words sound like machines?

In **Observe**, open the **Theme words** tab on the right and choose the saved theme **Machines and apparatus**. The panel lists the words of the whole library that sit closest to *machines, engines and electrical apparatus*, set against plain everyday writing: *mechanics* (11 uses in 10 passages), *electrical* (113 uses in 103 passages), *electrician*, *wiring*. The word *steady* beside each says the list does not change much when the anchor is split in two. See [Theme words and labels](/wiki/theme-words-and-labels).

![Theme words with Machines and apparatus chosen: mechanics, electrical, electrician, electrically and wiring at the top of the list.](images/sample-project-theme-words.webp)

### 3. What did the Tyger become?

Among the sample's reworked poems are Poe's *A Dream Within a Dream* (**After the end of the world**, from the group *The last person alive*), Wordsworth's *I Wandered Lonely As a Cloud* (**Lonely as a star**, from *Stars and the night sky*) and Blake's *The Tyger* (**Machine Tyger**, from *First contact*). In **Texts**, search for "Tyger", open the row of *The Tyger* and choose **Open Machine Tyger**. Its swapped words are underlined: Blake's "forests" are now "cities", and "symmetry" has become "mechanism". The last verse closes on "silicon". Right-click an underlined word to see where it came from. See [Compose](/wiki/compose) and [Steering swaps by theme](/wiki/compose-steering).

![Compose with Machine Tyger open: the reworked Tyger on the page, swapped words underlined, and the passages they came from on the right.](images/sample-project-compose.webp)

### 4. What does it look like on paper?

Open **Zines**. Of its ten zines, **The Machine Tyger** is an 8-page mini zine, 69 × 94.5 mm, printing on A4, still marked Draft. Its cover reads "William Blake, reworked with words from science fiction, leaning toward machines." Choose **Open** to see the poem on a page and the words it came from on the facing page. See [Zines](/wiki/zines).

![Zines: The Machine Tyger selected, with its cover, size and the Open and Export buttons.](images/sample-project-zine.webp)

## What needs Ollama

Opening the map, the regions, the groups, the compositions and the zine needs nothing else. A new search has to read your question with the embedding model, so it needs Ollama running with `nomic-embed-text`. If it is not, Speculate says so and offers to check again. See [Databases and embedding](/wiki/databases).

## Making it your own

The sample is an ordinary project. Change it, add to it or export it. If you delete the project, the books, databases and texts it brought stay in your library until you delete them too, as with any project. See [Projects](/wiki/projects).
