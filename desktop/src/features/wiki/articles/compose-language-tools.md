---
title: Language tools in Compose
section: Write
order: 14
summary: Parts of speech, lemmas, other forms of a word, keeping the form, the ranked candidate list and matching a stretch of grammar.
---

Compose still works as it always did: click a word, replace it, discover a word in its place. The language tools are extra, and they stay out of the way until you open them. They live in the panel you open by right-clicking a word, and none of them changes click-to-swap.

The examples use the reworked *London* and *The Tyger* from the [sample project](/wiki/sample-project), as set up in [Compose](/wiki/compose).

## The language line

Right-click a word to open its panel. Under its candidates there is one quiet line that says what the word is, for example "noun · singular · lemma beast" or "verb · past tense · lemma see". A chevron at the right end of the line opens the rest.

- **The lemma** is the dictionary form of the word. Click it to light every form of it in the passages beside the text (all of *see, sees, saw, seen* and *seeing*), with a count for each form. Click again to turn it off.
- **Role** says in plain words what the word does in its sentence, such as "the object of *in*", "the main verb of its sentence" or "forms one phrase with *appalls*".

Hovering a word in the text also lights its other forms in the passages, not only the same spelling.

### Example 1: lighting the forms of a noun

In the reworked *London* the word *beast* stands where *blood* was. Right-click it, open the language line, and click the lemma **beast**. Every *beast* in the passages is marked, and the card the word came from opens with the passages before and after it.

![The word panel for beast with the lemma lit: the role, Other forms, Keep the form and All candidates, and every beast marked in the passage beside it.](images/compose-language-lemma.webp)

The same panel without the lemma lit shows what is inside it: the role ("the object of *in*"), **Other forms**, the **Keep the form** switch and **All candidates…**.

![The word panel for beast with the language tools open: the line noun, singular, lemma beast, then Other forms, Keep the form and All candidates.](images/compose-language-panel.webp)

### Example 2: a verb whose forms are mostly not in the sources

Right-click the verb at the start of line 1 (*wandered* before any swap), open the language line and click the lemma. The panel says "verb · past tense · lemma wander", the role "the main verb of its sentence", and "In the passages wandered ×1, wandering ×1". That is a useful answer: the verb you started with is rare in the group, and the lighter forms in the list below it (*wander, wanders*) are made from the word, not found in your books.

![The word panel for the verb wandered: lemma wander, the role the main verb of its sentence, the count of its forms in the passages (wandered once, wandering once), and the form list.](images/compose-language-lemma-verb.webp)

## Other forms

**Other forms** lists every form of the word: *see, sees, saw, seen, seeing*. Choose one to switch the word to it.

The forms come from an English word-form dictionary, not from guesswork, so irregular words come out right. A form that your sources do not contain is drawn lighter, with the note "Lighter forms are not in your sources: they are made from the word." That keeps the line between your books and generated text visible. For an unusual word the form is made by a rule and is marked "made by rules, may be wrong". English only; a few words are ambiguous (*lie* and *lay*).

## Keep the form

**Keep the form** is a switch under the forms. It is off by default. When it is on, swaps keep the tense and number of the slot: *walked* is replaced by *drifted*, not by *drift*. The note beside it says "Swaps use the tense and number of this word".

### Example 3: the same word, with Keep the form on and off

The test is the verb at the start of line 1 of *London*, *wandered*, a past-tense verb. Four clicks with **Keep the form** on give *proceeded*, *pursued*, *reaped* and *secured*: every one is put in the past tense, because the slot is. Rules make a form only for a word the dictionary does not know at all, so a word it knows as something else (*dearer*, the comparative of *dear*, which the parser sometimes takes for a verb) is left out rather than turned into *dearered*.

![Four clicks on wandered with Keep the form on: proceeded, pursued, reaped, secured, all past tense.](images/compose-language-keepform-anim.webp)

Revert the line, switch it off and click four more times, and the verbs come in whatever form the passages happen to use: *arched*, *lumbered*, *preserved*, *resounded*. Here all four happen to be past tense, because the passages tell their stories in the past tense; nothing made them so. So off does not mean "base forms": it means no matching, and what you get depends on how each passage wrote the verb. The two sets of words differ too, not only their endings.

![Four clicks on wandered with Keep the form off: arched, lumbered, preserved, resounded, each as the passages wrote it.](images/compose-language-keepform-off-anim.webp)

The switch is set in the word's panel, here with the language tools open:

![The word panel for a verb with Keep the form switched on, and the note Swaps use the tense and number of this word.](images/compose-language-keepform.webp)

## All candidates

**All candidates…** opens the ranked list of every candidate for this word, with **Search candidates** to narrow it. It is in the order clicks go through: best passage first, and within a passage the words most distinctive to the group first. The count is every candidate; when there are more than 500, the list shows the first 500 and says so, and the search looks through all of them. Choosing a word from the list is exactly the same as clicking to it. Use it when the next click is not the word you want. When a theme is being [steered toward](/wiki/compose-steering), each row also carries a small bar for how well the word fits the theme.

### Example 4: choosing from the whole list

Right-click the verb *flow* in "Near where the chartered Thames does flow" and open **All candidates…**. The list is headed "Words for "flow"" and counts 435 verbs. Each row shows the word, its dictionary form and its passage rank (*turned* is #2, *saw* #3, *equipped* #7), and a word made from a form rather than found in your books would say "not in your sources" (none does at the top of this list). With a theme being steered toward, each row has a small bar for how well it fits, as here. Type in **Search these words** to narrow 435 words to the few you want.

![The ranked candidate list for the verb flow: 435 verbs, each with its dictionary form, a bar for its fit with the theme and its passage rank, and the Search these words box.](images/compose-language-candidates.webp)

## Matching a stretch of grammar

Drag across a stretch of the poem, a few words or a whole sentence. A click is still a swap, but a drag selects, and with a paragraph group open the closest matching stretch in each passage is lit. Right-click the selection to open the phrase menu: it lists each word with its part of speech in plain words (determiner, adjective, noun), says how many similar structures the passages hold, and has previous and next buttons that step through them, marking each one in the passages pane. The menu also starts a new page at the phrase. Escape or a click elsewhere closes it. Nothing appears over the text until you right-click.

This changes no text. It is a way to find passages that are built like your line, to read them for rhythm.

### Example 5: an adjective, a noun, a conjunction and a noun

In *The Tyger*, drag from *immortal* to *beast* in "What immortal hand or beast" and right-click. The menu lists *immortal* (adjective), *hand* (noun), *or* (conjunction) and *beast* (noun), and says "31 similar structures in 40 passages". The Passages pane repeats the structure and says the closest match is lit in 31 of the 40 passages; in the first card, "by patience and concentration" is marked as a stretch built like the line.

![The phrase menu for what immortal hand or beast: four words with their parts of speech and 31 similar structures in 40 passages.](images/compose-phrase-menu.webp)

Press **Next similar structure** and the pane steps to the next stretch, marking it in the card that holds it:

![Stepping through similar structures with the next button: each press marks another stretch built like the selected phrase in a different passage.](images/compose-phrase-steps-anim.webp)

### Example 6: when the tagging is a little off

Select "dread hand and what dread feet" and right-click. The menu lists six words, and *dread* is tagged as a noun both times, because the group's books often use it as one. Only 2 similar structures turn up in the 40 passages. That is the cue to right-click *dread*, choose **Treat as…** and set it to adjective, so that the phrase is read as you hear it. Compose depends on automatic tagging, and **Treat as…** is how you correct it (see [Compose](/wiki/compose)).

![The phrase menu for dread hand and what dread feet: six words, dread tagged as a noun, and only 2 similar structures in 40 passages.](images/compose-phrase-menu-2.webp)

## Where the word forms come from

The forms come from LemmInflect. Its dictionary is derived from the SPECIALIST Lexicon of the U.S. National Library of Medicine. It is listed with the other licences in the app's credits.

Back to [Compose](/wiki/compose). Next: [Steering swaps by theme](/wiki/compose-steering).
