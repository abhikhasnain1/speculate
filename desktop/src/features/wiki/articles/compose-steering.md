---
title: Steering swaps by theme
section: Write
order: 15
summary: Lean swaps toward a saved theme or label, and read the drift meter to see how far a poem moved.
---

With **Steer by theme**, swaps can lean toward a theme, and a meter tells you whether your poem really moved toward it. It is opt-in and out of the way: with it off, a click is exactly what it always was.

Steering needs a [paragraph group](/wiki/groups) on the text first. The themes and labels it offers are the ones saved in that group's database. You make them in Observe: see [Theme words and labels](/wiki/theme-words-and-labels). The sample project comes with one prepared theme, **Machines and apparatus**, and the examples below use it.

## Choosing a theme

Open **Steer by theme** in the Compose toolbar. (The button is named so that it is never confused with the app's Light, Dark and System **Theme** button in the top bar.) In a narrow window it is a small sliders icon; in a wide one it carries its name. In the panel, the **Theme** menu offers:

- **No theme**;
- each **Saved theme** of the database;
- each **Saved label**;
- **Type phrases…** to describe a theme in your own words. Eight to twelve differently worded phrases steer best.

![The Theme menu of the Steer by theme panel open: No theme, Machines and apparatus under Saved theme, and Type phrases.](images/compose-steering-menu.webp)

The choice is remembered for each text. While steering is on, the button is lit, and its name for assistive technology and in the narrow icon form reads "Steering by theme" with the name of the theme.

## Leaning the swaps

Switch on **Lean swaps toward this theme**. A click, and the candidate list, then favour words that fit the theme. With the switch off, a click is exactly as before. The word panel says when a swap was leaned ("Leaning toward Machines and apparatus", with **Turn off**), and in the ranked candidate list each word has a small bar for how well it fits the theme.

![The panel with Machines and apparatus chosen and Lean swaps toward this theme switched on; the drift meter says there are no swaps yet.](images/compose-steering-lean.webp)

Steering has to score the candidates against the theme, so the first leaned click on a text can take several seconds to land, and the later ones are usually quicker. The word does not change until the swap arrives, so give each click a moment before the next. While it works, a chip at the bottom of the page says what is happening: "Finding words that lean toward “Machines and apparatus”…". It goes when the new word lands.

### Example 1: the first click on a steered text

*London*, the group **First contact**, the theme **Machines and apparatus** and **Lean swaps toward this theme** on. Click **street**. For a few seconds (about five in the recording) the word stays as it was, dimmed, and the chip is on screen; then **street** becomes **mechanism** (from *A Martian Odyssey*, rank 5 in the group) and the chip goes. Without the chip the pause would look like a click that did nothing.

![A first click on street with steering on: the chip says Finding words that lean toward Machines and apparatus, and then street becomes mechanism.](images/compose-steering-busy-anim.webp)

Page references no longer come up. The group's books are full of "p. 20" and chapter numbers, and an earlier version offered **p.** as a noun. This time I clicked through the nouns of the poem about forty times with leaning on and got only words: *touch*, *idea*, *elbow*, *canal*, *spot*, *beast* and *silicon*, and for the proper noun *Thames*, *wig*, *Professor*, *Jupiter* and *Egyptians*. No page reference, no roman numeral.

## The drift meter

The drift meter answers a fair question: did the poem move toward the theme because of the swaps, or would any swaps have moved it this much? It works whether or not leaning is on.

Speculate reads the poem before and after your swaps and measures how far it moved toward the theme. It then does the same for many sets of random swaps of the same size, to learn what chance alone does. The result is shown in **noise units**: how much a random set of swaps usually moves the poem. While it works the meter says "Measuring…" with a count.

- Until the movement is clearly bigger than chance, the meter says "No clear movement yet".
- When it is, it says the poem "Moved toward" the theme, more than random swapping would explain, and how many noise units that was against how many random sets.
- **Swaps that did the most** names the swaps behind the movement, each with its own units, for example "symmetry → mechanism". When the whole is not clearly more than chance, the list is headed **Swaps that stand out on their own**.
- With no swaps it says "No swaps yet".

The meter measures the embedding model's sense of closeness to the theme, not a fact about the poem. The small **?** by its title explains this. A theme made from one phrase is a weak measure, so prefer a saved theme or label.

### Example 2: an honest "no clear movement yet"

The same *London* after five leaned swaps: "I wandered through each chartered touch", "Near where the chartered wig does flow", "the mind-forged pterodactyls I hear", "Every blackening elbow appalls" and "Runs in beast down palace-walls". The meter reports **No clear movement yet**: the change is within what random swaps of the same size do (under 2.0 noise units). There is no "Swaps that stand out" list, because no single swap stood out either.

![The drift meter after five leaned swaps in London: No clear movement yet, within 2.0 noise units, and no swap that stands out.](images/compose-steering-drift.webp)

What it shows: leaning is a nudge, not a guarantee. The first-contact group has few machine words, and the meter will not pretend otherwise. Five swaps in a sixteen-line poem is also a small change. Run it again and the swaps come out differently, because the candidates the leaning prefers are only the best-fitting few.

### Example 3: a poem that did move

*The Tyger* in the sample was reworked toward the same theme, with leaning off for the meter reading. Choose **Machines and apparatus** and wait for the count to finish: the poem "Moved toward" the theme, more than random swapping would explain, **3.5 noise units against 80 random sets of the same 9 swaps**. **Swaps that did the most** names the two behind it: **symmetry → mechanism** (4.2 units) and **forests → cities** (2.5 units).

![The drift meter for The Tyger: moved toward Machines and apparatus, 3.5 noise units against 80 random sets, symmetry to mechanism at the top.](images/compose-steering-drift-tyger.webp)

### Example 4: asking a different question of the same poem

Choose **Type phrases…** and write eight lines about something else entirely, here a pastoral theme: "a quiet village at harvest time", "cattle grazing in a green meadow" and so on. Press **Use these** and the meter measures the same nine swaps against the new theme. This time: **No clear movement yet** (within 2.0 noise units), and the only swap that stands out on its own is **forests → cities**, at 2.9 units, a swap that moved the poem *toward* the village in a way chance seldom does.

![The Type phrases panel with eight pastoral lines and the drift meter reading No clear movement yet for The Tyger.](images/compose-steering-typed.webp)

What it shows: the same swaps can move a poem toward one theme and not another. The meter answers "toward what?", and it is why a saved theme is a better ruler than a single typed phrase.

Back to [Compose](/wiki/compose).
