---
title: Compose
section: Write
order: 13
summary: Rework a poem by swapping its words for words from a group, with history, variants, formatting, focus and effects.
---

Compose is the editor. Open it from the sidebar or press [[Mod+5]]. The start page lists your open tabs and recent compositions, with "Open a text…" and "New text".

The examples here use the bundled [sample project](/wiki/sample-project). The poem is William Blake's *London*, from the **Texts** library, and the words come from the sample group **First contact: a stranger from another world** (the 40 passages closest to "meeting a living creature from another world, strange, intelligent and friendly"). Everything below can be repeated on the sample in a few minutes.

## The layout

Your text is on one side and the bound [group](/wiki/groups) on the other. You can resize the split and swap the sides with **Swap sides**. Show or hide the passages with [[Mod+P]]. The group you chose is remembered with the text, even if you leave before the first swap, and once you swap a word it is locked to that variant so every change can be traced to one set of passages.

![London opened in Compose with the First contact group chosen: the poem on a page, the group's passages beside it.](images/compose-london-start.webp)

Under the title bar the toolbar holds the variant menu, the group, **Swap words** and **Edit text**, Undo and Redo, **History**, **Effects**, **Steer by theme**, **Passages**, **Swap sides**, **Focus** and a **More Compose actions** menu. A narrow window folds some of these into icons. Hover an icon to see its name.

## Replacing words

Click a word and Speculate replaces it with a word of the same part of speech taken from the group.

- Click again to move to the next candidate.
- The candidates are every word of that part of speech in the group's passages. They come in the order of the passage each was found in, best first; within one passage, the words most distinctive to the group come first (the words its passages use more than the rest of the database, as in Observe's [Distinctive words](/wiki/observe#distinctive-words)). Each word you click starts at its own point in that order, so two words rarely offer the same first swap.
- Shift-click to go back.
- Next and Previous always move, through every candidate and back through the original word. The original comes round again after the last candidate.
- A group with only one candidate for a word switches between that candidate and the original.
- Clicking one word again and again is one step of history: one Undo takes the word back to what it was before you started clicking it. If you click your way back to the word you began with, nothing is left to undo.

Every replacement remembers the exact passage and position it came from. Changed words are underlined, and the passage a word came from is the first thing you see when you open the word panel (below).

### Example 1: cycling one word, then undoing it

In *London*, the first line reads "I wandered through each chartered street". Clicking **street** four times walks through four nouns from the group, one per click, and then a single [[Mod+Z]] puts **street** back. The animation shows exactly that: four clicks, four different words, one undo.

![Clicking the word street four times replaces it with a new noun each time; one Undo returns the original word.](images/compose-cycle-anim.webp)

What it shows: the group is a pool of real words, each with a passage behind it, and a run of clicks on one word costs only one undo. In the [history sheet](/wiki/compose#history-and-revert) the run is one line, and the undo shows as the line struck through.

### Example 2: a poem of swapped words

Clicking through *London* the same way gives a poem like this one, shown in the riso-pink look from the Effects section. The highlighted words are the swaps, and the passages on the right are the group's. The poem is the one used for the other worked examples on this page, in [Steering swaps by theme](/wiki/compose-steering), in [Language tools in Compose](/wiki/compose-language-tools) and in [Zines](/wiki/zines).

![The reworked London in Compose with its swapped words highlighted in pink and the group's passages beside the page.](images/compose-london-reworked.webp)

The Tyger, in the same sample, is an older reworking of Blake: *mechanism* stands where *symmetry* was and *beast* where *eye* was. It shows what a finished composition looks like with the passages open.

![The Tyger in Compose with swapped words underlined and the passages they came from beside the text.](images/compose-tyger-swapped.webp)

Typing freely is allowed and is recorded in the history. [[Mod+Z]] undoes the last change and [[Mod+Shift+Z]] (or [[Mod+Y]]) puts it back; both work for typing, swaps, formatting, page breaks and part-of-speech overrides, and a new change ends the redo. Cut, copy, paste and select all ([[Mod+X]], [[Mod+C]], [[Mod+V]], [[Mod+A]]) behave as in any text editor.

When a swap changes "a" to "an" or the other way round, the article is fixed in the same change, and plural words are swapped for plural words. A variant's change count counts changed words, not clicks.

## The word panel

Right-click a word, in Swap words, Edit text or focus mode (or press the Menu key or [[Shift+F10]] on it in Swap words), to open one panel with its candidates, previous and next, and icons to revert the word, show its source passage, treat it as another part of speech and start a new page there. Under them is a quiet language line (for example "noun · plural · lemma canal") that opens the [language tools](/wiki/compose-language-tools). For a word you have changed, the panel also says what it was and where the new word came from (the source title, the passage rank and the page when known); nothing floats over the text on hover or on a left click. The panel stays open while you click or move between words and follows the current word. Click empty space, or right-click the same word again, to close it.

Right-clicking a word you have changed also brings up its source passage: the word marked inside the passage it came from, open with the passages before and after it. With the Passages pane open the card opens there; in focus mode, where the pane is not shown, the same card appears inside the word panel. While editing, a right-click on selected text keeps the browser's own menu (cut, copy, paste), and a right-click on a word you have not selected opens the panel.

![The word panel for a swapped word: the original it replaced, the passage it came from, and the passage opened beside the text with the word marked.](images/compose-word-panel.webp)

### Example 3: where did this word come from?

Right-click a swapped word in the reworked *London*. The panel names the word it replaced ("Was blood") and the book and passage rank it came from ("A Martian Odyssey · #1"), and the first card in the [Passages pane](/wiki/compose#the-passages-panel) opens with the word marked and the text before and after it. If you do not like the word, the arrow icon reverts it to the original, and **Treat as…** (below) changes what kind of word it is.

## The Passages panel

The Passages panel is the group's passages, in the order the group saved them. Each card is headed by the book, the passage's rank (`#1`) and its score; two chips at the top say which search made the group and which model read it. Show or hide the panel with **Passages** or [[Mod+P]], and move it to the other side with **Swap sides**. Words that a swap came from are underlined in the passages, in the passage look set under **Context** in [Effects](/wiki/compose#effects).

![Passages hidden, shown again and moved to the other side: the page grows to fill the space and the poem keeps its place.](images/compose-passages-toggle-anim.webp)

### Example 4: what is around this passage?

Click the head of a card and it opens. The first card of the *London* group is from *A Martian Odyssey*, "The people of the mud cities along the canals", score 0.7260, and it holds the word *beast* that took the place of *blood*. Open it and two more blocks appear: **Before this passage** (Jarvis explaining that Tweel and his people are worthy of friendship) and **After this passage** (the party leaving the dying dream-beast). Click the head again to close it. It is how you check that a word you took from the group means what you hoped, in its own story.

![The first passage card opened: the passage with beast underlined, then Before this passage and After this passage.](images/compose-passages-card.webp)

### Example 5: which words could this slot take?

Move the pointer over a swapped word, here *beast*, and the passages light every word that could stand in its place: every noun in the group's passages, in the passage colour. The ones that are already used by a swap (*touch*, *elbow*, *beast*) stay underlined. Move away and the marks go. It is the quickest way to see how much choice a slot has, and where the choices are.

![The pointer over the word beast: every noun in the passages is marked, and the words already used by swaps are underlined.](images/compose-passages-hover.webp)

## Edit text and the format bar

Switch from **Swap words** to **Edit text** to type, delete and format. While you edit, the format bar stays in one place above the sheet and acts on the selection: paragraph style, font, size, bold, italic, underline, strikethrough, text colour, highlight, alignment, line and letter spacing, letter case and clear formatting. Swap words has no formatting, so nothing floats over the text. Formatting is saved with the text and survives swaps.

![Edit text mode with the fixed format bar above the page, italic switched on for a selected line of the poem.](images/compose-edit-format.webp)

### Example 6: setting one line apart

In *London*, click in the line "Marks of weakness, marks of woe.", press [[Home]] then [[Shift+End]] to select it and switch on italic. The line is italic in Swap words too, in the zine studio and in print, and a later swap in another stanza does not touch it.

## History and revert

The history sheet lists every replacement and edit with its source rank and score. A run of clicks on one word is listed as one replacement. **Revert whole text** returns the text to its original after a confirmation, and Undo brings the revert back exactly. You can also revert a single word from its panel. The sheet is not modal: close it with its own **Close** button, not Escape, so you can keep working in the text beside it.

![The History sheet listing each swap of the reworked London with its rank and score, an undone run struck through, and Revert whole text below.](images/compose-history.webp)

### Example 7: reading the change log

Make a few swaps in *London*, cycle one word and undo it, then open **History**. The sheet shows the group the variant is bound to, with its description and its query, and under **Change log** one row per change, newest first ("blood → beast, noun, rank 1, score 0.7260"). The run of clicks that was undone appears twice: once as a struck-through replacement ("cry → silicon", marked "undone") and once as the undo that took it back ("Undo → silicon → cry"). Everything that ever happened to the text is listed, including the times you reverted it, so the count at the top ("8 changes" in the picture) grows with the text's life, not with the poem on the page. That is the whole audit trail: each word has a source rank, and each rank points at a passage. The sheet is as wide as its panel and never scrolls sideways.

## Variants and the More menu

A text can have several variants, each with its own group, swaps and [effects](/wiki/compose#effects). Pick one from the variant menu at the left of the toolbar, which lists Original, each variant and **New variant**.

![The variant menu open: Original, Variant 1, Variant 2, Variant 3 with a tick, and New variant.](images/compose-variant-menu.webp)
 **More Compose actions** holds **Save as variant**, **Rename variant…**, **Add to zine…**, **Export as text** and **Revert whole text**.

![The More Compose actions menu open: Save as variant, Rename variant, Add to zine, Export as text and Revert whole text.](images/compose-more-menu.webp)

**Save as variant** makes a whole copy of the variant you are on, named "… copy": the same words, swaps and their marks, the passage each swapped word came from, formatting, effects and history, so Undo works on the copy as it did on the first one. From then on the two are separate: changes to one leave the other alone. **Revert whole text** on the copy goes back to the original text, as on any variant.

**Add to zine…** places the variant in a [zine](/wiki/zines) with its effects, so the page looks exactly as you left it here.

## Focus

Focus mode hides the chrome while you write: **Focus** in the toolbar, [[F11]] or [[Mod+Alt+F]] go in, and Escape (or **Leave focus**) comes back. The text stays on its own page and keeps its place, selection and undo when you go in and out, and the page re-measures to the free space so lines never break in the wrong place. Right-click still opens the word panel, with the source card inside it.

![Focus mode: only the poem on its page, with Swap words, Edit text and Leave focus at the top right.](images/compose-focus.webp)

### Example 8: the poem alone

Press [[F11]] in *London*: the sidebar, toolbar and passages go, the poem stays where it was on the page with its swaps marked, and the only controls left are the two modes and **Leave focus**. Click a word and it still swaps. Press Escape and everything comes back, with the same selection and the same undo.

### Example 9: where did this word come from, without leaving focus

In focus mode right-click a swapped word, here *touch* in the first line. The word panel opens beside it, with the candidates ("12 of 496 nouns"), the line "Leaning toward Machines and apparatus" with **Turn off**, "Was street · The Lost World · #2", and the source card inside the panel: the passage with *touch* marked, then the text before it and after it. The Passages pane is not shown in focus mode, so the card comes to you. Escape closes the panel, and Escape again leaves focus.

![Focus mode with the word panel open on touch: it was street, from The Lost World, rank 2, and the passage it came from is shown inside the panel.](images/compose-focus-word-panel.webp)

## Zoom and paper

Zoom the page from 25% to 800%: hold Ctrl and scroll (or pinch) over the text, press [[Mod+=]] and [[Mod+-]], or use the controls under the page. [[Mod+0]] fits the width and [[Mod+1]] returns to 100%. Text stays sharp at every zoom. Pick a paper size (A3, A4, A5, A6, B5, US Letter, US Legal or Tabloid, portrait or landscape) next to the zoom; it is saved with the composition. Compositions made before paper sizes keep their window-width page. **Page break** starts a new page at the word you have focused or right-clicked.

### Example 10: choosing a size

The paper menu next to the zoom lists **Window width** (the default) and then each size with its measures: A3 · 297 × 420 mm, A4 · 210 × 297 mm, A5, A6, B5, US Letter, US Legal and Tabloid. A button beside it switches between portrait and landscape.

![The paper size menu: Window width, A3, A4, A5, A6, B5, US Letter, US Legal and Tabloid.](images/compose-paper-menu.webp)

### Example 11: a page the size of a small zine

Choose **A6 · 105 × 148 mm**. The poem now sits on a narrow page about the shape of a mini zine page: lines that fitted a window-wide page wrap ("I wandered through each / chartered touch,"), and the page margins hold the poem in a column. Nothing in the text changes, only where the lines break. Choose **Window width** again to return, and use **Page break** to start the second page where you want it.

![London on an A6 portrait page: the lines wrap to the narrow page, with the passages beside it.](images/compose-paper-a6.webp)

## Part-of-speech overrides

Speculate tags each word with a part of speech. When it gets one wrong, use **Treat as…** on the word and pick the right one, so replacements come from the right kind of word. Only that word changes; its candidates come from the chosen part of speech.

![The Treat as dialog for the word bright, listing noun, verb, adjective, adverb, proper noun, preposition and the other parts of speech.](images/compose-treat-as.webp)

Compose depends on automatic part-of-speech tagging, so now and then a candidate is odd. In the example poem the proper noun *Thames* was offered **wig**, which the tagger had marked as a proper noun in a passage. Page references such as "p. 20" in the scanned books, and roman numerals, are no longer offered as swap words: I clicked through the nouns of *London* about forty times with steering on, and the verb *wandered* a few dozen times with it off, and neither came up. When a candidate is odd, click on to the next one, or revert the word.

## Effects

The **Effects** drawer ([[Mod+E]]) is where the look of the poem is set: how the words you changed, the passages they came from and the text around them look. Effects are saved with the variant, with all their parameters, so a variant placed in a [zine](/wiki/zines) looks exactly as you left it here, in the studio, in print and in the thumbnails.

![The Effects drawer at the top: four presets, the Composition and Context tabs, and the word highlight styles with live previews.](images/compose-effects-drawer.webp)

The drawer has **Presets** at the top (Quiet underline, Pink overprint, Struck through, Yellow bleed, and your own, each with a live sample) and two tabs under them.

- **Composition** styles the words you changed. **Word highlight** chooses the style (underline, block, rounded block, superscript or subscript citation, struck ghost, riso overprint, ink bleed or marginal tick), the colour from the Riso, Ink, Botanical, Neon night and Archive palettes or your own, and then opacity, corner radius, underline thickness and offset, ghost opacity, citation placement and the word's box (padding, margin, border and shadow). **Text** has font, size, weight, kerning, word, line and paragraph spacing, indent and alignment. **Experimental** is for breaking the rules on purpose: misregistration (across, down and the angle), ink bleed, grain, roughness, wobble, skew, rotation jitter, blend mode and overprint. **Layout behaviour** holds **Keep text tidy**. The sections other than Word highlight are collapsed until you open them.
- **Context** styles the source passages the words came from: the passage theme (**Highlight all on hover**, **Trail**, **Outline** or **Margin index**), colour, opacity, outline thickness and trail length, and then the same range as the words: box, border and shadow, misregistration, ink bleed, grain, roughness, wobble, skew, jitter, blend and overprint, so the source word can echo the change you made. **Passage layout** has its own **Keep text tidy**.

A control that would do nothing for the chosen style (grain on an underline, the ghost slider on a block, citation placement on anything but a citation) is dimmed, and hovering it says why. Citation numbers on the same line fold into one margin label such as 1–3. A blank line between stanzas is exactly one line high with no paragraph spacing of its own, so the break is the line above's spacing plus one line, however much paragraph spacing is set; zine frames and print match.

The drawer is not modal, so you can keep clicking words while it is open. It closes with its own **Close** button. The zine studio's **Effects** panel is this same editor, so a look made here can be adjusted there. The zine's Riso mode is a separate print-ink mode, described in [Zines](/wiki/zines).

![Four looks for the same words cycled in turn: block, rounded block, superscript citation, struck ghost, riso overprint and underline.](images/compose-effects-looks-anim.webp)

### Example 12: riso overprint with misregistration

A riso print puts each ink down in a separate pass, and the passes never land exactly on top of each other. To make that look: choose **Riso overprint** under Word highlight, open **Experimental**, and set **Misregistration X** to 9 and **Y** to 5 (the number beside each slider can be typed into). The pink ink now sits off to the right and below the black word, as it would on a real press.

![The reworked London with Riso overprint selected: each swapped word printed in pink slightly off register, with the Experimental controls open.](images/compose-effects-riso.webp)

Drag **Misregistration X** and the offset follows live:

![Misregistration X moving from 0 through 12 and back: the pink fill stretches out to the right of each swapped word, which stays covered, and shrinks back.](images/compose-effects-misregistration-anim.webp)

**Keep text tidy** (under **Layout behaviour**) is on by default: the text around a highlight reflows and lines grow so nothing overlaps, and a riso misregistration gets the room it needs instead of being held back. With a 12 px offset in both directions, the page below grows its line spacing; turn the switch off to let the effect overlap its neighbours on purpose.

![Keep text tidy on: the lines are spaced so the offset pink blocks never touch the lines above or below.](images/compose-effects-tidy-on.webp)

![Keep text tidy off: the same offset blocks now overlap the neighbouring lines.](images/compose-effects-tidy-off.webp)

### Example 13: struck ghost and margin numbers

A second look for another poem. On *The Tyger*, **Struck ghost** shows the word you replaced, struck and faded above the new one, so a reader can see what was there.

![The Tyger with the Struck ghost style: each new word has the replaced word faintly struck out above it.](images/compose-effects-ghost.webp)

Switch to **Superscript citation** and set the citation placement to **Margin**, and every swap gets a number, printed in the margin beside its line and as a superscript after the word. On the **Context** tab choose **Margin index** and the source words in the passages carry the same numbers, so number 2 in the poem and number 2 in the passage are the same word.

![The Tyger with superscript citation numbers on the swapped words and the same numbers in the margin.](images/compose-effects-citations.webp)

![The Context tab with Margin index selected: the source words in the passage carry the numbers of the swaps they became.](images/compose-effects-citations-context.webp)

### Presets

Whatever you set can be saved: type a name in **Save these settings as…** and press **Save preset**. Your preset joins the built-in ones and carries every parameter.

![The Presets row of the Effects drawer with a saved preset called Offset pink beside the built-in ones.](images/compose-effects-preset.webp)

The **Context** tab has its own range of controls. This animation steps through the four passage themes on the sample's first card:

![The Context tab: Highlight all on hover, Trail, Outline and Margin index applied in turn to the source passage.](images/compose-effects-context-anim.webp)

### Example 14: the Yellow bleed preset

The preset **Yellow bleed** is a one-click look: swapped words on a yellow highlighter-style fill. Applied to *The Tyger* in Compose, it is also what a [zine](/wiki/zines) frame shows once you press **Match Compose**.

![The Tyger with the Yellow bleed preset: swapped words on a yellow fill.](images/compose-effects-yellow.webp)

## Next

[Language tools in Compose](/wiki/compose-language-tools) covers the language line, other forms and phrases; [Steering swaps by theme](/wiki/compose-steering) covers the theme button and the drift meter; [Zines](/wiki/zines) shows where the poem goes next.
