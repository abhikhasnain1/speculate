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

![The passage preview for A Journey to the Centre of the Earth: chapters on the left, passages the cleanup has already left out, with their reasons, on the right.](images/passage-preview-journey.webp)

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

I imported Verne's *A Journey to the Centre of the Earth* and, before embedding it, asked how each passage size would cut it. The line above the cards said:

| Passage size | Passages |
| --- | --- |
| Paragraph | 2,124 |
| 2 sentences | 3,159 |
| 3 sentences | 2,594 |
| 5 sentences | 2,239 |

The numbers go the other way from what you might expect. A window of two sentences gives the most passages, because it splits every long paragraph and leaves the short ones whole. A window of five sentences comes back close to the paragraph count, probably because most of the book's paragraphs are shorter than five sentences already. The words (84,851) never change; only the cut does. For a book of dialogue and short paragraphs like this one, Paragraph is a fair choice. For a book of long paragraphs, a sentence window keeps every passage small enough to be about one thing.

![The passage size switching between Paragraph, 2 sentences and 3 sentences, with the count beside it changing after a moment.](images/passage-preview-size-anim.webp)

## Example 2: leaving out what the cleanup missed

The cleanup caught the Project Gutenberg header (title, author, release date, credits) and the licence: 255 sections and passages were left out before I touched anything. But the first two passages that were kept are not the story. Passage 1 is a "Redactor's Note" about a numbering of Verne's works. Passage 2 is the table of contents of all 44 chapters run together in capitals (258 words).

I used **Leave out** on each. The line then read "2,122 passages · 84,500 words · 257 left out", and the next card is the story's first sentence: "Looking back to all that has occurred to me since that eventful day, I am scarcely able to believe in the reality of my adventures." The two passages I removed now sit with the other left-out cards, marked "You left this passage out." The chapter list says "partly left out" beside the book's title. I saved, and the footer of the preview reminds you that "What you leave out is saved with the source".

![The preview after leaving out the Redactor's Note and the table of contents: both listed as left out by me, the story's first paragraph is passage 1.](images/passage-preview-leave-out.webp)

When I first tried **Story starts here** on the table of contents by mistake, the preview said "Story starts at “CHAPTER 1 MY UNCLE MAKES A GREAT DISCOVERY …”" and everything before it was left out too, with the reason "Before the story starts." **Remove marker** took it back. Mark the first real paragraph, not the first card.

## Example 3: a longer book

*Equality*, Bellamy's sequel to *Looking Backward*, makes 1,625 passages from 153,936 words, with 208 left out and 92 that look odd or short. Its outline has seven chapters, and the full Project Gutenberg licence at the end is already unticked with the reason "Project Gutenberg licence or header text, not part of the book." The cards that begin the list are the header lines, "Title: Equality", "Author: Edward Bellamy" and so on, and the illustration caption "[Illustration: EDWARD BELLAMY.]", each left out for being a title page or "Fewer than 8 words, too short to be a passage on its own."

![The preview for Equality: seven chapters, the Project Gutenberg licence unticked, and the header lines and illustration caption listed as left out.](images/passage-preview-equality.webp)

## What is saved

What you leave out is saved with the book, so every database built from it uses the same choices, and it still holds when you change the passage size.

If you change what is left out for a book that already has a database, only the passages that changed are embedded again.

The preview is also where to look when Project Gutenberg's licence, credit lines or a transcriber's note were left out of a book on import: they start out unticked with a reason, and you can include any of them again.
