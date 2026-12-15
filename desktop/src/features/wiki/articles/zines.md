---
title: Zines
section: Publish
order: 16
summary: Lay out a zine in the studio with frames, Context frames, pictures and riso inks, then print or export it as a PDF.
---

A zine is a small printed booklet. Open **Zines** from the sidebar or press [[Mod+7]]. The library shows your zines as cards with live cover thumbnails; select one to see its cover, format, size, status and projects.

![The Zines library with London, off register selected among the sample's zines, and the detail panel with Open, Export and the project the zine belongs to.](images/zines-library.webp)

The worked example on this page is a new zine, **London, off register**: the reworked *London* from [Compose](/wiki/compose), placed beside the words it replaced, printed in two riso inks and exported as PDF. The sample project also contains a finished zine, **The Machine Tyger**.

## Making one

**New zine** asks for a title, an optional description and a fold format:

- **8-page mini zine**: one sheet of paper, one cut, folded into eight pages (69 × 94.5 mm each on A4).
- **16-page booklet**: two sheets.
- **Reader PDF**: pages in reading order, for screens.

## Zines in projects

A zine can belong to a [project](/wiki/projects). Select it and use **Add to project** under **Projects** in its detail panel (the sample's zines are already in "What's in a Sci-Fi Poem", and the library filter chip shows it), **Add to project…** in its right-click menu, or **Add all to project** for a selection. A new zine made while a project is open is added to it. A zine in a project travels in the project's `.speculate` file with its pictures and comes back when the file is imported. See [Project files](/wiki/project-files).

### Example 1: the sample's zines

Open **Zines** with "What's in a Sci-Fi Poem" active: the chip says "In project ▸ What's in a Sci-Fi Poem" and the library lists only that project's zines. Select one and its detail panel ends with **Projects** and the project's name, as in the first picture on this page.

### Example 2: a new zine joins the project by itself

With the same project active, choose **New zine**, call it "Pocket Tyger", and create it. Nothing else to do: back in the library the new card is first, and its detail panel lists the project under **Projects**, with a cross to take it out and **Add to project** to put it in another. Nothing is deleted by detaching: the zine is only no longer part of that line of work.

![The Zines library with Pocket Tyger selected beside London, off register and the sample's zines: the project chip above the cards and the project's name under Projects in the detail panel.](images/zines-library-project.webp)

## The studio

The studio is a freeform canvas. Tools run down the left (Select, Text, Composition, Paragraph group, Context, Picture, Shape, Hand), the pages are in a strip underneath with **Layout**, add, duplicate and delete page, and the right panel has **Inspector**, **Layers** and **Inks** tabs. Spreads show as facing pages; the arrows beside the spread, or a click on a page in the strip, turn to other pages (with Reduce motion on, the pages change at once). Zoom with the controls at the bottom right. The shortcuts are in [Keyboard shortcuts](/wiki/keyboard-shortcuts).

![Turning from pages 2 and 3 to pages 4 and 5 and back with the spread arrows.](images/zines-page-turn-anim.webp)

A page holds **frames** that you can move, resize, rotate, group, lock and layer: text frames, composition frames (a text from Compose), Paragraph group frames, Context frames, picture frames and shapes. **Layout** starts a page from Blank, Cover, Text, Text and picture, Full picture, Composition, Paragraph group or Composition and context.

### Text frames and the text bar

The selected frame's tools sit in a fixed row above the page, never floating over the text. For a text frame the row is the format bar: paragraph style, font, size (type any size from 1 to 999 pt, decimals included; plus and minus move one point), bold, italic, underline, strikethrough, colour, highlight and more. Every selected frame also has **Colour**, **Alignment** (align, distribute, layer order) and **Properties** (position, size, rotation, opacity, padding, lock). Guides help frames snap into line; **Fit text** shrinks text to the largest size that fits (down to 4 pt) in every kind of frame, and says so when even 4 pt is not enough.

The **Cover** layout puts its rule line between the title and the subtitle, however many lines the subtitle has. Draw a text box with the Text tool and it stays selected with its handles. Click it once to select, double-click (or press [[Enter]]) to type; [[Escape]] goes back to selected. An empty box stays where you drew it until you delete it, and prints nothing.

![The cover of London, off register with the title selected and the text bar above the page: style, font, size, bold, italic and colour.](images/zines-cover-text-bar.webp)

**Example 3, a cover.** Create the zine, choose **Cover** for page 1 (the title is the zine's title), double-click the empty subtitle and type "Blake's London, reworked with words from first contact and printed in two inks". Select the title and the text bar shows its size and style.

**Example 4, a colophon.** Give page 7 the **Text** layout and type a heading and a paragraph. The same bar formats the selection; this one is in the zine's reading serif at 6.65 pt, marked "fitted" because auto-fit chose the size.

![A text page in the studio with the colophon frame selected: the text bar shows the style, font, size and format buttons.](images/zines-text-frame.webp)

### Text boxes

The **Text** tool draws a box: choose it in the tool rail, drag on the page, and the box stays selected with its handles. Double-click inside it, or press [[Enter]], to type; [[Escape]] goes back to selected.

#### Example 5: draw, double-click, type

On page 2 of the new zine, draw a box near the top, double-click inside it and type at once, without waiting for the cursor: "What the hammer? What the chain? In what furnace was thy brain?" Every letter is in the box, starting with the first. The animation does exactly that, and the line wraps by itself when it reaches the box's edge. Earlier versions dropped the first letters typed straight after the double-click.

![Drawing a text box on an empty page, double-clicking it and typing straight away: the whole line arrives, from the first letter.](images/zines-textbox-typing-anim.webp)

#### Example 6: a caption in the same box type

Draw a second box at the foot of the page, double-click, type "William Blake, Songs of Experience, 1794", press [[Ctrl+A]], choose **Bold** and press **Larger** three times. The text bar above the page shows the size (6.65 pt becomes 9.65 pt), **Bold** lit, and the box keeps its place while the text grows inside it. This is the same bar as in the cover and the colophon above.

![The caption box in edit mode: the whole line selected, Bold on and the size at 9.65 pt in the text bar.](images/zines-textbox-format.webp)

### Moving, copying and crossing pages

Drag a frame to move it, and snap it to the page, its margins, guides and the other frames, including those on the facing page. Hold [[Alt]] while you drag to copy: a copy stays where the frame was the moment you start, you carry the new one, and it is selected when you let go. Press or release [[Alt]] during the drag to switch between moving and copying; one undo takes the whole thing back. On facing pages you can drag a frame across the spine: it is drawn whole over both pages, the page it would land on is outlined, and it belongs to the page its middle is over when you let go (a frame can hang over its page edge by a few millimetres at most, as a bleed). Selected frames and groups go together, and with several frames selected **Rotate** in the Inspector turns them together about their middle. [[Ctrl+X]], [[Ctrl+C]] and [[Ctrl+V]] cut, copy and paste frames between pages and zines, and paste text or pictures from other apps.

#### Example 7: copying a line with Alt

On page 2 select the box with the line from *The Tyger*, hold [[Alt]] and drag it down the page. The original stays where it was, you carry a copy, and long violet guide lines show where the copy lines up with the page margins and the other box as it passes. Let go and the page holds two frames with the same line; the copy is the selected one.

![Dragging a text box with Alt held: the original stays, a copy follows the pointer with snapping guides, and it lands lower on the page.](images/zines-copy-alt-anim.webp)

#### Example 8: moving a caption across the spine

Select the caption at the foot of page 2 and drag it right. It is drawn whole over both pages, so you see where the line would break across the fold; once its middle passes the spine, page 3 is outlined in violet. Let go and the caption belongs to page 3: page 3 now holds it, and page 2 keeps only the other frames.

![Dragging the caption across the spine of a spread: page 3 is outlined while the frame is over it, and the frame lands on page 3.](images/zines-cross-spine-anim.webp)

## Composition frames and Context frames

A composition frame holds a text from Compose. Choose **Composition and context** as a page layout, click **Choose a composition**, pick the text and then its variant ("Variant 1 · 8 changes"). The frame shows the poem exactly as you left it in Compose, effects included, and a composition shows Compose's latest version as soon as you save it there. **Fit text** shrinks a poem that overflows the frame (the red marker at the frame's corner says it does). A poem too long for the page even at 4 pt can be split: put a page break in it in Compose, then place one part in each frame with **Poem part** in the frame's eye button.

A **Context frame** tells what happened in a composition: which words were replaced, and by what. There are three ways to make one. Asking for a second Context on a page that already has one for the same composition selects the one that is there (see "Example 13" under Numbers and ticks). Apply the **Composition and context** layout, which puts a composition and its linked Context side by side. Select a composition, open **Context** and choose **Add beside** (same page) or **Add on facing page** (the other page of the spread, level with the composition). Or draw a Context frame and pick its composition. The older **Paragraph group** is a separate layout and frame, and pages made before keep theirs.

**What it shows.** By default a Context lists only the replaced words, each in the same Word style as its new word in the composition, so the first word of the Context looks like the first word of the composition and you can match the two at a glance. Each row sits level with the words it tells about, as long as **Level with the composition** is on: on the same page wherever the Context stands (beside the composition, over it, or lower down) and on the facing page, so you can move it between the two pages and back and the rows follow the poem. It keeps up when either frame moves, resizes or changes size, and in print. A Context on a different spread from its composition has nothing to line up with, so its rows flow, and the **Context layout and look** panel says so. Turn **Level with the composition** off to let them flow anywhere. Selecting either frame outlines both and tags the other with a small "Composition" or "Context" label; it paints nothing on the words.

### Example 9: the Context beside the poem

On page 4 the poem is on the left half of the page and its Context beside it. Each replaced word (*street*, *Thames*, *face*, *cry*, *man*, *manacles*, *church*, *blood*, *plagues*) stands level with the line it was replaced in, in the same ink-bleed block as the new word, so each new word and the *street*, *Thames* or *face* beside it are visibly the same slot.

![A composition frame with its Context frame beside it on the same page: the replaced words stand level with the lines they were replaced in.](images/zines-context-beside.webp)

### Example 10: the Context on the facing page, with numbers

Select the composition on page 2, open **Context** and choose **Add on facing page**. The Context appears on page 3, at the same height as the composition, so its rows are still level with the lines. Because the two pages are now read together, Speculate also gives every swap a number: a small superscript after the word, a figure in the margin beside the line, and the same number in a circle in the Context. That is the margin citation numbering from [Compose](/wiki/compose), and it is switched on for you: adding a Context to a composition that does not draw numbers changes the frame's effects to superscript citations, so its button reads **Effects: Custom** until you press **Use Compose's effects**.

![A spread of London, off register: the poem with margin numbers on page 2 and the numbered replaced words on page 3 level with their lines.](images/zines-context-facing.webp)

**Numbers and ticks.** Margin citation numbers and marginal ticks are drawn in a strip inside the frame (the text column is a little narrower to make room), so they show on the page, in the thumbnails and in print. Numbers come on by themselves when the composition shows citation numbers, so the numbered words and the numbered Context match.

#### Example 11: ticks in the margin

Put *The Tyger* in a frame on page 4 ("Choose a composition", then the text and its variant), press **Fit text** (the whole poem is six stanzas, so it settles at 4.6 pt), open **Effects**, choose **Marginal tick** and pick Riso pink from the colour palettes. A short pink dash appears in the margin beside every line that holds a swapped word: nine lines for the nine swaps, and each swapped word carries a dotted underline. The poem has not moved: the strip for the ticks is inside the frame. Nothing else on the page changes, so a reader can see at a glance which lines were touched.

![The Tyger on a zine page with Marginal tick in pink: a dash in the margin beside every line with a swapped word, and a dotted underline under the word.](images/zines-margin-ticks.webp)

#### Example 12: numbers in the margin

Put the reworked *London* on page 6, open **Effects**, choose **Superscript citation** and set its placement to **Margin**, and pick Riso blue. Each swap now carries a small number after the word and the same number at the right edge of its line: *touch* 1, *Jarvis* 2, *silicon* 3, *idea* 4, *silicon* 5, *ideas* 6, *elbow* 7, *idea* 8, *elbows* 9. Swaps 4 and 5 share a line, so the margin beside it reads 4, 5. The numbers do not depend on a Context: this frame has none yet.

![London on a zine page with superscript citation numbers in blue: touch 1, Jarvis 2, silicon 3, idea 4 and silicon 5 on one line (4, 5 in the margin), ideas 6, elbow 7, idea 8, elbows 9.](images/zines-margin-numbers.webp)

#### Example 13: a Context only once

Select that frame, open **Context** and choose **Add on facing page**: the Context appears on page 7, level with its lines, and its rows carry the same numbers in circles (1 street, 2 Thames, 3 face, 4 cry, 5 man, 6 manacles, 7 church, 8 blood, 9 plagues). Press **Add on facing page** a second time and nothing is added: Speculate selects the Context that is there and says "Already there. This composition already has a Context on page 7. It is selected."

![The Context on page 7 selected after pressing Add on facing page a second time, with the notice: Already there, this composition already has a Context on page 7.](images/zines-context-already-there.webp)

### What a Context shows, and how

The eye button lists every part: number (**Auto**, **On** or **Off**), replaced word, struck through, arrow, new word, source, group labels and the passage notes. What you switch off does not print. A composition frame set to show its Context has the same parts in its eye; while it shows the composition, its eye lists the title, author, source and so on.

![The eye menu of a Context frame: Numbers Auto, On or Off, and switches for replaced word, struck through, arrow, new word, source, group labels and passage notes.](images/zines-context-parts.webp)

**Context layout and look** (the icon beside the link button) chooses **Replaced words** or **Source passages**, groups the words by **Word** (one a line), **Sentence** or **Paragraph**, keeps **Level with the composition**, and styles each part: colour, background, size, bold and italic.

![The Context layout and look panel: what it lists, how the words are grouped, Level with the composition and the style of a part.](images/zines-context-look.webp)

Choosing **Source passages** turns the Context into the passages the words came from, with the words marked and numbered like the poem:

![The Context frame showing source passages: the passage text with the swapped words highlighted and numbered.](images/zines-context-sources.webp)

A Context whose rows stand level with a poem that runs past the frame offers **Stop lining rows up**. A Paragraph group frame that holds more passages than the page can take offers **Show the first N passages**, the most that fit at about 6 pt; **Passages shown** sets the number by hand.

## Word style and Match Compose

**Effects** on a frame (the button reads **Effects: From Compose**, **Effects: Custom** or the preset's name) sets how the words you changed, the passages they came from and the text around them look. A composition frame starts out exactly as you left it in Compose: the same preset and every parameter, the font, line spacing and alignment, and bold, italics and colours in the text. The panel is the same editor as Compose's Effects drawer, with the same presets above its Composition and Context tabs, and it works the same on Paragraph group and Context frames. What you change here is kept on the frame only; the composition is not touched, and **Use Compose's effects** takes the frame back.

![The Effects panel on a zine frame: Use Compose's effects, the presets, the Composition and Context tabs and the word highlight styles.](images/zines-effects-panel.webp)

A poem you place on a page stays the version you placed. If the original changes, select the frame: a note in the Inspector says which version it shows ("Showing version from revision 338"), and **Match Compose** in the toolbar moves that one frame forward to the latest. Nothing is written over the page.

**Example 14, matching a changed look.** In Compose, apply the **Yellow bleed** preset to *The Tyger*. In the zine **The Machine Tyger**, select the poem on page 2: the Inspector says it shows an older version. Press **Match Compose**; the note goes and the toolbar reads **Effects: Yellow bleed (Compose)**.

![The poem frame of The Machine Tyger selected before matching: the Inspector says Showing version from revision 338 and the toolbar reads Effects: Standard.](images/zines-match-compose-before.webp)

![The same frame after Match Compose: the note is gone and the toolbar reads Effects: Yellow bleed (Compose).](images/zines-match-compose-after.webp)

The effects are separate from the zine's Riso inks, and in a Riso zine their colours print in the inks you chose. The page, the thumbnails and the PDF all match Compose.

## Pictures

An empty picture frame says **Choose picture…**. Click it, double-click it, or drop an image file on the page. PNG, JPEG, WebP and GIF work; WebP and GIF are stored as PNG. A selected picture's toolbar has **Fill the frame**, **Show the whole picture**, **Crop**, **Replace picture**, **Remove picture** and **Picture filter**.

**Example 15.** Give page 6 the **Full picture** layout and choose an image (here a halftone ring made for the example). It fills the page edge to edge. In a Riso zine the filter menu offers **Original**, **Greyscale**, one entry for each ink (here "blue ink" and "fluorescent pink ink") and **Duotone**:

![The Picture filter menu on a picture frame of a two-ink zine: Original, Greyscale, blue ink, fluorescent pink ink and Duotone.](images/zines-picture-filter.webp)

## Riso mode

Riso mode limits a zine to up to three ink colours and shows how they overprint. Open the **Inks** tab and switch on **Print with Riso**. Speculate asks first: every colour in the zine is converted to the nearest ink, and the undo history is cleared, so you cannot step back past that point. Then click inks to try them. The preview shows them at once, but nothing is converted until you press **Apply inks** (or **Discard**). **Show riso preview** shows the spread as it would print on the chosen paper, with **Offset (misregistration)** and **Grain** sliders; fluorescent inks look brighter on paper than on screen. The colours on screen approximate real inks; the separation plates are what a print studio should use.

**Example 16: two inks.** Switch Riso on, choose **Blue** and **Fluorescent Pink** (2 of 3 inks), press **Apply inks**. The text turns blue, the superscripts and marks of the Compose effects print in pink, and the pictures follow the paper.

![The Inks tab with Print with Riso on and two inks chosen, Blue and Fluorescent Pink, beside the spread.](images/zines-riso-panel.webp)

![The riso preview of the spread: blue text with pink underlines and numbers slightly off register on cream paper.](images/zines-riso-preview.webp)

## Print and export

Print preview ([[Mod+Alt+P]]) shows the imposed sheet at full size, with the fold instructions.

![The print preview of the 8-page zine: the sheet with its cut line, fold lines and page numbers, and the four fold steps below.](images/zines-print-preview.webp)

**Export…** ([[Mod+Shift+E]]) opens a large window with the options on the left and the sheet as it will print on the right, cut and fold marks included. It offers a **Booklet sheet** (imposed on any paper size, with cut and fold marks), a **Reader PDF** and, in riso mode, **Riso separations** (one plate per ink). It warns about empty pages ("2 empty pages … will print blank") before it exports. Imposition is the arrangement of pages on a sheet so that, once printed and folded, they read in order. Speculate does it for you.

![The Export dialog on Booklet sheet: the paper size, the cut, fold and registration marks switch and the imposed sheet at right.](images/zines-export-dialog.webp)

![The Export dialog on Reader PDF: one PDF page per zine page, at the finished size.](images/zines-export-reader.webp)

![The Export dialog on Riso separations: one plate per ink, black on white, with registration marks, and One file per ink.](images/zines-export-separations.webp)

### Example 17: checking the PDF

Export the reader PDF and open it. It has eight pages of about 69 × 94.5 mm, as the studio shows them. The spread of the poem and its Context:

![Pages 2 and 3 of the exported reader PDF: the poem in blue with its margin numbers and the numbered replaced words, the numbers and the marks under the words in orange-red.](images/zines-pdf-spread.webp)

and the other pages (cover, "How it was made", the picture, the colophon and the closing page):

![Pages 1, 5, 6, 7 and 8 of the exported reader PDF: cover, a text page, the halftone picture, the colophon and the closing page.](images/zines-pdf-pages.webp)

The booklet export is one A4 sheet with the pages upside down where the fold needs them, the cut line with scissors and the fold lines dashed:

![The exported booklet sheet: eight pages imposed on A4, the cut line, dashed fold lines and the instruction line below.](images/zines-pdf-booklet.webp)

In riso mode **One file per ink** writes one plate per ink, and with it off **Riso separations** writes one PDF with every plate in it, sheet by sheet, ink by ink. Each plate carries only the marks printed in its own ink. I exported *London, off register* both ways with Blue and Fluorescent Pink, and looked at every plate: the blue plate holds the text, the picture, the circled numbers of the Context and a light screen under the marked words; the pink plate holds the ink-bleed blocks behind the swapped words, the small margin numbers and the screened words of the Context pages, and none of the text. The two plates of the single PDF are the same two plates as the separate files. Open each plate before you take it to a print studio and check that every ink has its marks and that none is empty.

![The two plates of the exported zine, blue above and fluorescent pink below: the blue plate holds the text, the picture and a light screen under the marked words, the pink plate the blocks behind the swapped words, the margin numbers and the screened Context words.](images/zines-pdf-plates.webp)

Right-to-left layout is not supported.
