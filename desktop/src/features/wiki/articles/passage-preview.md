---
title: Previewing passages
section: Library
order: 8
summary: Read a book as numbered passages before embedding it, and leave out what is not the story.
---

Before a book is embedded, Speculate cuts it into passages. **Preview passages…** lets you read those passages first and leave out the parts that are not the story: a copyright page, a foreword, an index, or a few paragraphs you do not want on the map.

Nothing is embedded until you confirm.

## Opening the preview

- From **Sources**, select a book and choose **Preview passages…** in its details. The button there is **Save**: it saves what you leave out with the book.
- From the **Embed** sheet, choose **Preview the passages…** next to the passage size. Its button is **Use these passages**.

![The passage preview for Edison's Conquest of Mars: chapters on the left, passages the cleanup has already left out, with their reasons, on the right.](images/passage-preview-edison.webp)

The preview opens at the top of the book each time.

## Reading the passages

The passages appear as numbered cards in reading order, each with its word count. A line beside **Passage size** says how many passages the book makes, how many words it has, how many are left out and how many look odd or short. A card the cleanup distrusts says why: "Very short: 11 words", "All capitals: this may be a heading or a page header."

**Passage size** switches between **Paragraph**, **2 sentences**, **3 sentences** and **5 sentences**. The cards are cut again, so you can see what each choice does before you choose. It takes a moment: about a second or two, and up to ten the first time a book is cut a new way. For a database that already exists the size is fixed and the preview says so.

## Leaving things out

The list on the left is an outline of the book: its chapters or sections, each with a tick box and a word count. Untick a section to leave it out.

- Speculate's own cleanup has already guessed what is not the story. Those sections start out unticked, with the reason beside them: "Looks like a copyright page", "Looks like a table of contents", "Project Gutenberg licence or header text, not part of the book". Tick one to put it back.
- On a passage card, **Leave out** removes just that passage.
- **Story starts here** and **Story ends here** mark where the story begins and ends. Everything before the start marker or after the end marker is left out. **Remove marker** takes a marker back.
- Left-out parts stay in the list with **Include again**, so nothing disappears without a trace. **Undo that change** reverses the last thing you did, and **Back to suggestions** throws away all your changes and returns to what the cleanup chose.

With the list of passages focused you can use the keyboard: the arrow keys move, [[X]] leaves a passage out, [[S]] marks where the story starts, [[E]] marks where it ends and [[Enter]] puts a left-out part back.

## Example 1: what size should a passage be?

I opened Serviss's *Edison's Conquest of Mars* from the sample project and asked how each passage size would cut it. The line above the cards said:

| Passage size | Passages |
| --- | --- |
| Paragraph | 1,326 |
| 2 sentences | 1,771 |
| 3 sentences | 1,513 |
| 5 sentences | 1,361 |

The numbers go the other way from what you might expect. A window of two sentences gives the most passages, because it splits every long paragraph and leaves the short ones whole. A window of five sentences comes back close to the paragraph count, probably because most of the book's paragraphs are shorter than five sentences already. The words (65,158) never change; only the cut does. For a book of dialogue and short paragraphs like this one, Paragraph is a fair choice. For a book of long paragraphs, a sentence window keeps every passage small enough to be about one thing.

![The passage size switching between Paragraph, 2 sentences and 3 sentences, with the count beside it changing after a moment.](images/passage-preview-size-anim.webp)

## Example 2: leaving out what the cleanup missed

The cleanup caught the Project Gutenberg header (title, author, release date, language, the link to other formats) and the licence: 70 sections and passages were left out before I touched anything. (The credits line also says "You left this passage out.", because the sample project left it out by hand.) But the first passage that was kept is not the story. Passage 1 is the list of chapter numbers, "Chapter I. II. III. …" up to XVIII, run together (19 words).

I used **Leave out** on it. The line then read "1,325 passages · 65,139 words · 71 left out", and the next card is the story's first sentence: "It is impossible that the stupendous events which followed the disastrous invasion of the earth by the Martians should go without record…" The passage I removed now sits with the other left-out cards, marked "You left this passage out." The chapter list says "partly left out" beside the book's title. **Save** keeps the change, and the footer of the preview reminds you that "What you leave out is saved with the source".

![The preview after leaving out the list of chapter numbers: it is listed as left out by me, and the story's first paragraph is passage 1.](images/passage-preview-leave-out.webp)

**Story starts here** on the story's first paragraph does the same in one step: the preview says "Story starts at “It is impossible that the stupendous events …”" and everything before it is left out, with the reason "Before the story starts." **Remove marker** takes it back. Mark the first real paragraph, not the first card.

## Example 3: a longer book

*Looking Backward, 2000 to 1887*, Bellamy's utopia, makes 817 passages from 77,574 words, with 59 left out and 43 that look odd or short. Its outline has five chapters, and the full Project Gutenberg licence at the end is already unticked with the reason "Project Gutenberg licence or header text, not part of the book." The cards that begin the list are the header lines, "Title: Looking Backward, 2000 to 1887", "Author: Edward Bellamy" and so on, each left out because it "Looks like a title, copyright or publisher page."

![The preview for Looking Backward: five chapters, the Project Gutenberg licence unticked, and the header lines listed as left out.](images/passage-preview-looking-backward.webp)

## What is saved

What you leave out is saved with the book, so every database built from it uses the same choices, and it still holds when you change the passage size.

If you change what is left out for a book that already has a database, only the passages that changed are embedded again.

The preview is also where to look when Project Gutenberg's licence, credit lines or a transcriber's note were left out of a book on import: they start out unticked with a reason, and you can include any of them again.
