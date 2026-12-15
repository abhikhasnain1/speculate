---
title: Observe
section: Explore
order: 10
summary: Ask a database questions, read the 3D map, the Overview and the axis strip, filter and colour it, and save, compare and revisit what you find.
---

Observe is where you ask a database questions. Open it from the sidebar or press [[Mod+6]]. Pick a database to start; one click opens it. Press [[/]] to jump to the query box.

The examples in this article all use the bundled sample project, the database **Science fiction, 1666 to 1935**: 21 books and stories cut into 17,944 paragraphs. Open the sample ([Sample project](/wiki/sample-project)) and you can repeat every one of them.

![The 3D map of the sample database after the search "a machine that thinks": every paragraph is a pale point, and the ten best matches are numbered violet markers.](images/observe-3d-machines.webp)

Observe remembers where you were in each database: the view, the query, the filters, the selection and the camera. Leave for another screen and come back, and it opens where you left it. The database chooser shows databases that are still embedding, failed, empty or out of date, and does not open the broken ones. Beside the map, a second panel holds **Passages** and **Theme words**; see [Theme words and labels](/wiki/theme-words-and-labels).

With no query yet, the panel offers your **Recent queries** and the **Saved groups from this database**: one click puts a query back, or opens the group.

## Ways to search

Text, Arithmetic, Axis and Both sit along the top of the query bar. **More** holds Like these, Distinctive passages, Outliers and Bridges. Each type has a one-line hint under the bar, and the "?" next to it lists them all. Every search ranks all 17,944 paragraphs by meaning, not by the words they contain, and the best ones light up on the map as numbered markers.

| Search type               | Example                       | What it finds                                                                  |
| ------------------------- | ----------------------------- | ------------------------------------------------------------------------------ |
| **Text**                  | `a storm at sea`              | Passages closest in meaning to the words you typed.                            |
| **Arithmetic**            | `king - man + woman`          | Passages near the result of adding and subtracting ideas.                      |
| **Axis**                  | `calm <-> violent`            | Passages ordered along the line between two ideas.                             |
| **Both**                  | `sea & grief`                 | Passages that match every term, so a passage about only one of them ranks low. |
| **Like these, not those** | passages you pick             | More passages like the ones you like and unlike the ones you reject.           |
| **Distinctive passages**  | Herland against the rest      | Passages that set the chosen sources apart from the others.                    |
| **Outliers**              | compared with nearby passages | The odd ones out: passages unlike what surrounds them.                         |
| **Bridges**               | between two regions           | Passages that sit between two regions of the map.                              |

Choose how many results to keep, from 1 to 100, and ask for that many from each source instead of overall with **Per source**. Every card shows the book, the score and the matching words.

### Text

Type a word, a phrase or a whole sentence and press Enter. A longer description usually finds better matches than one word, because it gives the search more to go on.

![Typing "a storm at sea" and pressing Enter: the map lights up and the numbered results appear in the panel.](images/observe-query-lights-anim.webp)

**Example 1: where do the machine passages sit?** Searching `a machine that thinks` puts _The Time Machine_ first (a Psychologist explaining why "this machine" cannot be seen), followed by four from _The War of the Worlds_ (the Martians' machines, "intelligent mechanisms"), one from _The Mummy!_, one from _A Princess of Mars_ and one from _A Martian Odyssey_ (a creature that is "a dead-alive automaton of silicon"). They are not one cluster: on the 3D map the markers sit in several places. The **Positions** view (below) shows the other answer, which books they come from and how far through each book.

**Example 2: a storm at sea.** The best matches are not the stormy parts of the book about the sea. They are a rough crossing in _Mizora_, a sailor overboard in _The Last Man_, a leaking vessel in _The Mummy!_ and then _Twenty Thousand Leagues under the Sea_. Meaning is matched, so "an air-ship in a storm" outranks a calm paragraph that only mentions the sea.

![The best matches for "a storm at sea": Mizora, The Last Man, The Mummy! and Twenty Thousand Leagues, as numbered markers and as cards.](images/observe-text-storm.webp)

### Arithmetic

Arithmetic adds and subtracts ideas. Write them as a sum in the query box (`sea + storm - calm`), or open **Terms** and give each term its own box and a **weight** (a weight of 2 counts the term twice). Each term is embedded and added or subtracted with its weight, and the passages nearest the result come back.

**Example 1: king − man + woman.** The top results are passages about a Queen in _The Mummy! A Tale of the Twenty-Second Century_ ("it is the Queen", "do homage to my Queen"), then _The Last Man_ ("I would not marry a reigning sovereign") and _Friend Island_, where a ship is a lady. Take away the man and add the woman, and a king becomes a queen.

![Arithmetic "king - man + woman": the best passages are about queens and reigning sovereigns, mostly from The Mummy!](images/observe-arithmetic-queen.webp)

**Example 2: machine − metal + flesh.** The first result is the handling-machine in _The War of the Worlds_ "as a crablike creature", and then a face in _The Lost World_, a monster in _A Princess of Mars_ and the pyramid-beast in _A Martian Odyssey_: machines made living, creatures made mechanical.

![Arithmetic "machine - metal + flesh": the results are creatures and machines that look like creatures.](images/observe-arithmetic-flesh.webp)

When an arithmetic query has something added and something taken away, the 3D map tints every passage along the line from the subtracted side to the added side, and the legend names both ends ("man" to "king + woman"). It is the same tint as an axis search, without the Axis view. A small note in the corner of the map, "No axis arrow in this arrangement", says why no arrow is drawn; it sits on the map, not in the toolbar above it.

### Axis

An axis query measures how far each passage leans toward one idea or the other. Type the two ideas in the first two boxes, or write `calm <-> violent`.

- Results are ranked toward the second idea. For `calm <-> violent` the first result is the most violent passage. Swap the ideas to rank the other way.
- Each result says where it sits: "95% toward calm", "40% toward violent", or "midway". Hover the label to see the raw axis value.
- The optional **about…** box limits the ranking to passages about one word. Speculate first keeps the 200 passages most similar to that word, then ranks only those along the axis. It is a filter, not a third idea. In text, write it as `calm <-> violent about "sea"`.

**Example 1: what lies between calm and violent?** The best results at the violent end are the plain ones: a speaker in _The Lost World_ saying "I don't suppose he can always be so violent as that" (13 % toward violent), then a violent motion in _Mizora_ and an oath of revenge in _Frankenstein_. In the strip below, the middle of the line is the crowd. Select a dot in the middle and you read an ordinary paragraph, here a dining-room in _Mizora_ ("silver and china and fine damask"): neither calm nor violent, only described. Most paragraphs of a story say neither.

**Example 2: calm and violent, about the sea.** Adding `about "sea"` ranks only the 200 paragraphs most like "sea". All of the top results come from _Twenty Thousand Leagues under the Sea_, and the best are mild: "The sea is bad, the wind violent" (a few per cent toward violent). The sea of that book is a place of wonder more than of fury.

![The calm-to-violent axis about "sea": all the best results are from Twenty Thousand Leagues under the Sea, and the passage bars show how little each leans toward violent.](images/observe-axis-about-sea.webp)

### Both

Both takes two to four terms. In Both mode, type one term in each box and use **Add term** for more. In the Text box you can also write `sea & grief`, and Speculate switches to Both. A passage's score is its lowest match among the terms, so a high score means it matches all of them. Each card also lists the score for each term, such as "sea 0.64 · fear 0.66". Use it when a plain text search keeps returning passages about only one of your ideas.

**Example 1: machine & grief.** The best passage is in _The Mummy!_: a man in a rage over his treatment as a "devoted" servant of mankind, with "management" and "machine" both pulling (machine 0.60, grief 0.60). Second comes the Time Traveller waking with "a profound sense of desertion and despair" next to his machine in _The Time Machine_.

![Both "machine & grief": the best passages score about 0.60 on each term, and they come from The Mummy!, The Time Machine and Looking Backward.](images/observe-both-machine-grief.webp)

**Example 2: sea & fear.** The best passage is Captain Nemo's ship "fears neither the terrible tempests of the Red Sea" (sea 0.64, fear 0.66), followed by a sweet rest from "dread of danger" in _The Mummy!_. A plain `sea` search would have given you only the waters.

![Both "sea & fear": two term boxes joined by an ampersand, the numbered results on the map, and each card listing its two scores, such as sea 0.64 and fear 0.66.](images/observe-both-sea-fear.webp)

### Like these, not those

Use this when you can point at passages but cannot put them into words.

1. Run any search. On a result card choose the **Like** (+) or **Not like** (−) icon. The same icons appear on a Compare row when you hover it. A passage is in one list at a time, and each list holds up to 20. When a list is full, a message says so and the click does nothing; open **Like these, not those** and use **Clear** or the x on a passage to make room.
2. The query bar switches to Like these and shows your two lists, **Like** and **Not like**. Each passage is listed with its whole source title and the start of its text; use its x to remove it. **Use a saved group as examples** loads the first 20 passages of a group of this database into the Like list.
3. Press **Run** (or Search). The results are passages near the average of the ones you liked, pushed away from the ones you rejected.

The passages you picked never appear in the results. Examples belong to one database, so changing database starts empty lists.

**Example 1: Martian war machines.** Search `a thinking machine, made of metal, that reasons`, then mark three passages about the Martians' machines as Like and two about thinking and the brain as Not like.

![The Like these, not those bar: three liked passages about Martians and machines, two rejected ones about thought, and the Run button.](images/observe-like-examples.webp)

Run it, and the results are war machines and Martians, almost all from _Edison's Conquest of Mars_ and _The War of the Worlds_ (0.74 for the best), with none of the passages you picked repeated. The brain passages pushed the search away from philosophy and toward hardware.

![The results of the Like these search: the Martian machine passages cluster at the right edge of the map.](images/observe-like-results.webp)

**Example 2: a saved group as examples.** Choose the group _Stars and the night sky_ under **Use a saved group as examples** (it holds 40 passages, so the first 20 are loaded) and Run. The results are _The House on the Borderland_, one passage after another, at 0.90: the night-sky visions of that novel, the passages most like the group's own. A group is a good way to say "more like this whole set".

![The Like these search started from the saved group "Stars and the night sky": the best matches, about 0.90, are from The House on the Borderland.](images/observe-like-group.webp)

When your examples say what you mean, **Save as label** turns them into a saved label that ranks every passage. See [Theme words and labels](/wiki/theme-words-and-labels).

### Distinctive passages

Choose one or more sources under **Find distinctive passages in**. The results are passages from those sources that lean most away from the rest of the database. Choose **Chosen sources** under "Compared with" to compare against particular other sources instead: a second list appears, **Against these sources**. A source cannot be on both sides. Only passages from the sources you chose are ranked, so a source you leave out never shows up. Use it to see what one author or volume does that the others do not.

**Example 1: what is Herland about, that the others are not?** Herland against the rest of the database: the top results are all talk about women and men ("Women always do", "Only women there, and children", "a country of women only"), spoken by the three explorers before they arrive. It is the book's own subject, found without naming it.

![Distinctive passages for Herland against the rest of the database: the top results are the explorers talking about a country of women.](images/observe-distinctive-herland.webp)

**Example 2: women's utopias against a male utopia.** Choose _Herland_, _Mizora_ and _Sultana's Dream_, compare against _Looking Backward_ only, and the best passages come from _Mizora_: a farewell to its people, its flower gardens and conservatories, a speech about the care of mothers. Scores are low (0.22): a search of this kind ranks by difference, not by closeness to a phrase, so a low number is normal, and the panel does not add a "Weak matches" warning for it.

![Distinctive passages for three women's utopias against Looking Backward: the best results are Mizora's gardens and its care of mothers.](images/observe-distinctive-women.webp)

### Outliers

Outliers ranks passages by how different each one is from its context. **Compared with nearby passages** compares a passage with the three before it and the three after it. **Compared with the whole source** compares it with the average of its source. The optional **about…** box keeps only passages about one word, as in an axis query. It is useful for finding where a source changes tone, and for finding what the book printed that is not the story.

**Example 1: nearby.** The top outliers are chapter lists (_Edison's Conquest of Mars_, _Moving the Mountain_), and lines the author quoted in other languages: Italian verses in _The Last Man_ ("Di mie tenere frondi…") and a line of Spanish. Surrounded by English prose, they stand out. This is also a good way to find formatting and cleaning problems in a book you imported.

![Outliers compared with nearby passages: chapter lists and lines of Italian and Spanish verse stand out from the English prose around them.](images/observe-outliers-nearby.webp)

**Example 2: the whole source.** Compared with the average of their own book, the outliers are the technical asides: Captain Nemo's talk of pressure ("6,500 square…") in _Twenty Thousand Leagues_, a stock company of women and a lecture on how many cooks five hundred people need in _Moving the Mountain_, and the life expectancy of a Martian in _A Princess of Mars_. Every book has passages that stop telling the story to explain something.

![Outliers compared with the whole source: asides that explain, such as a pressure calculation and the life expectancy of a Martian.](images/observe-outliers-source.webp)

### Bridges

Bridges finds passages that sit between two regions of the map: a passage about the harbour that is also about the engine, say. Look at its nearest neighbours: if they split between two regions, the passage links them. Its **bridge score** is the smaller of its two biggest shares of neighbours (a passage with half its neighbours in one region and 40 % in another scores 0.40), and a passage only counts when the second region holds at least 30 %. Results are ranked by that score, and each card says which two regions it sits between and their shares.

- **Large regions / Small regions** chooses which regions to look between: the few big ones, or the smaller ones inside them.
- Pick **two regions** to see only the passages between exactly those; leave both on **Any region** to see the best bridges anywhere.
- Filters and **Must contain** apply as in every search, so you can ask for bridges within one author's sources.
- Bridges needs the regions of the map, so a database with fewer than 50 passages has none. It is a discovery search, like Outliers and Distinctive passages, and it can be saved as a group.

**Example 1: the best bridges anywhere.** The top result sits between "trees · door · saw" and "spirit · heart · soul" (47 % each): John Carter's passage from his body to Mars, "drawn with the suddenness of thought through the trackless immensity of space", which is both an action and a state of the soul. The next ones are _A Princess of Mars_ too: the roof of an egg chamber, the cavalcade. Several tie at 0.4667, because the score is a share of a small number of neighbours.

![Bridges between any regions on the Overview: the best bridges are passages from A Princess of Mars, each labelled with the two regions it sits between.](images/observe-bridges-any.webp)

**Example 2: between the sea and the planets.** Under **Large regions**, choose "sea · water · sun" and "warriors · great · planet". The passages are the ones where Mars has water: a waterway "two hundred miles north of us", the sun's ray stored in a building, the death of the moon.

![Bridges between "sea · water · sun" and "warriors · great · planet": passages from A Princess of Mars and Edison's Conquest of Mars about water and sun on other worlds.](images/observe-bridges-two.webp)

### Spread out

The **Spread out** switch next to Per source pushes near-duplicate passages down, so the top results cover more ground instead of repeating one idea. Speculate looks at the best ten times as many candidates as you asked for (up to 1,000), balancing how well each matches against how different it is from the ones already chosen. The first result stays the same. It works with every search type, in Compare cards and when you save a group. A saved group stores the order it was given, not the switch: it keeps the ranks it had when you saved, so it reopens exactly as it was.

**Example 1: forty passages about "the sea".** With Spread out off the forty are mostly the same sea; on, about thirty of the forty places change, and the list reaches nine books instead of eleven because the ranking prefers the next different passage to the next similar one. The first result, Captain Nemo's praise of the sea, stays first.

![Forty results for "the sea" with Spread out on: on the map, the dots keep to the sea region, but the order of the list has changed.](images/observe-spread-on.webp)

**Example 2: a phrase with a clear answer.** Searching `Martians` and turning Spread out on changes the order, not the answer: the best result (_The War of the Worlds_, "All night long the Martians were hammering") stays at the top and the same three books fill the list. Spread out is not a filter; it only stops one scene from taking all the places when a topic has many near-copies. For a broad topic it helps, and for a narrow one it does little.

## The 3D map

Every passage in the database appears as a point in one 3D map. It turns as a whole, and nothing stops it: you can turn it any way, as many times as you like, and move or zoom as far as you want.

![Turning the 3D map by dragging: the ten search results stay numbered while the cloud of paragraphs turns.](images/observe-3d-turn-anim.webp)

- Drag to turn the map. It turns around the selected point, or around the middle of the view when nothing is selected.
- Shift-drag or right-drag to pan, with no edge.
- Scroll to zoom toward the pointer. The zoom has no practical limit, so in a dense map you can get right up to one dot. Dots grow a little as you close in, so they stay easy to see and click.
- Click the map, then use W, A, S and D to fly (forward and back, left and right) and Q and E to move down and up. Flying slows down as you zoom in.
- Close up, the nearest neighbours of the selected or hovered passage are joined to it by lines and labelled, so you can follow them by clicking from point to point. A passage whose text Speculate already has (a result) is labelled with its first words; the others show their book and passage number ("The Time Machine · Passage 3"), and hovering one shows its card.
- **Reset view** always returns to the opening view.
- Hover a point to see it, and click to select it.
- Faint lines join neighbouring passages.
- Results are numbered markers. The best result is the biggest and the most prominent; the colour fades and the size shrinks with rank. A hovered passage gets a thin ring, and the selected one a thick ring with four ticks.
- The **Regions** button in the map toolbar names the regions of the map (see The Overview below), and **Colour: map region** tints the dots by region.
- The "?" in the map toolbar lists the gestures.

**Example 1: following neighbours.** Select the best result of `a machine that thinks` (the Psychologist's "machine" in _The Time Machine_), pan it to the middle and scroll in. Its nearest neighbours are labelled with their book and passage number, and all but one are other passages of _The Time Machine_ (the fifth is from _A Princess of Mars_): a book's own voice keeps its paragraphs together, which is why a map arranged by similarity gathers books into islands.

![Zoomed in on the best result of "a machine that thinks": its nearest neighbours are joined to it by dashed lines and labelled The Time Machine, Passage 3, 35, 10 and 239, and A Princess of Mars, Passage 649.](images/observe-3d-neighbours.webp)

**Example 2: turning the map.** Drag across the map and the whole cloud turns. The numbered markers stay on their passages while the cloud turns, so you can look at a result from every side, and see which of the others lie near it from one angle and far from it from another.

**Example 3: name the neighbourhoods.** Press **Regions** (the tag icon) in the map toolbar and the 3D map shows the names of the regions over the cloud: "sea · water · sun" at the upper right, "women · social · people" at the lower left, "heart · thought · eyes" in the crowded middle, and "mostly _The Mummy!_" at the upper left. The Martian results of `the Martians` sit at the right edge, outside the named crowds.

![The 3D map with Regions on: the names of the large regions are written over the cloud, and the Martian results sit at its right edge.](images/observe-3d-regions.webp)

### Similar together and Broad spread

The switch above the 3D map chooses how passages are placed.

- **Similar together** (the default) puts each passage near the passages most like it, so passages about the same thing gather into islands. Distance between islands is only roughly meaningful: what counts is who sits next to whom.
- **Broad spread** lays the passages out along the main directions in which they differ most. It is the arrangement older versions of Speculate always used, and it shows the overall shape of the library rather than its neighbourhoods.

![The same search on Similar together: passages form islands and arms, and the Martian results sit at the right edge.](images/observe-arrangement-similar.webp)

![The same search on Broad spread: one large round cloud, with the three direction lines in the lower left corner.](images/observe-arrangement-broad.webp)

![Switching the arrangement: the dots jump from the islands of Similar together to the round cloud of Broad spread and back.](images/observe-arrangement-anim.webp)

Speculate arranges a database by similarity as soon as it has been embedded, in the background. While that runs the map keeps showing the broad spread, and a small status card in the top-right corner of the map says what it is doing ("Arranging passages by similarity…", with the percentage once it is known, and "Grouping passages by theme…" when Group by theme is on). It does not get in the way of the map, and shows "Arranged by similarity" for a moment when the work is done. When it is done the dots move to their new places on their own. Nothing you have selected or searched for changes: only where the dots sit. A database with fewer than 50 passages is too small to arrange by similarity and stays on the broad spread. If the arrangement fails, the card says so and **Try again** on it asks for it once more.

The choice is remembered for each database. The **Positions** view is not affected by it.

### The corner marker

In **Broad spread** the small marker in the bottom-left corner has three lines, labelled 1, 2 and 3. They are the map's three main directions of difference between passages: 1 is the direction passages differ in most, then 2, then 3. The directions have no names, and nearby passages are similar. The map opens at a slight angle so all three lines show, and **Reset view** returns to it. Hover the marker for the same note.

In **Similar together** there are no main directions, so the marker is not shown.

### The axis arrow

After an axis query, in **Broad spread**, an arrow crosses the map from one idea to the other, labelled at both ends. It points toward the passages that lean most to each idea, and the faint points are tinted along it.

In **Similar together** no arrow is drawn: the two ends of an axis are averages of where the passages that lean to each idea sit, and in that arrangement the averages can land in empty space between islands. A small note at the bottom right of the map says so. The tint still shows where each passage falls on the axis, and the legend still names both ends, so you lose nothing but the arrow. Switch to **Broad spread** to see it.

### The Axis view

While an axis query is active, an **Axis** view appears next to 3D, Positions and Overview. It shows the axis as a line: the first idea at the left end, the second at the right, and every passage in the database as a dot at its own score. Dots that would overlap are stacked, so a crowd reads as a bulge. The results are the numbered markers.

Hover or select a dot as on any other view. Unlike the other maps, where a dot sits says something exact about its score, so this is the view to read an axis in. Left and right arrow keys move the selection along the line.

**Words on the line** is a switch above the strip. When it is on, words from the library sit along the line at their own scores, so you can see which words lean toward each idea. Click a word to see the passages that use it. The words come from the same list as [Theme words](/wiki/theme-words-and-labels); if you have chosen one book in the Theme words panel, the strip says "Words from" that book and uses its words only.

![Turning on Words on the line for calm to violent: words appear above the strip at the places where they lean.](images/observe-axis-words-anim.webp)

**Example 1: calm to violent.** The strip is a bell: nearly every passage is near the middle, and the 10 best results are a thin tail at the violent end. With the words on, "mind", "know" and "thought" sit toward the calm end (about 15 to 20 % of the way along), "man", "day" and "time" in the crowd in the middle, and "world", "love", "far", "father" and "quite" lean toward the violent side. The words are the library's common ones, so they say how the whole library reads: words of thought read as calm.

![The Axis view for calm to violent, with Words on the line on: a bell of passages with mind, know and thought at the calm end and love, father and quite toward the violent end.](images/observe-axis-middle.webp)

**Example 2: machine to nature.** `machine <-> nature` puts "martians" farthest toward machine, with "men", "man" and "mother" close by, and "water", "night" and "world" toward nature. The best results are passages about nature itself (a speech on human natures in _Mizora_, then "Nature is but one Infinite Self-moving Body", in _The Blazing World_), because the end is the word.

![The Axis view for machine to nature: martians at the machine end, water, night and world toward nature.](images/observe-axis-machine-nature.webp)

## The Positions view

**Positions** (next to 3D and Overview above the map) is not a flat map: it is a chart titled "Position in the source", with one lane per source, with where your matches fall in it. Left to right is the start to the end of the source. Up is how strongly a passage matches. For an axis query, up is the idea the results are ranked toward, and the scale reads "95% calm" to "midway" to "95% violent". Your results are numbered pins; every other passage is a faint dot. The chart scales to the lowest and highest score, so one extreme outlier can flatten the rest. Only the sources that have results show; **Show all sources** brings the others back.

**Example 1: which books, and where in them?** For `a machine that thinks` the lanes are _A Princess of Mars_ (1 result), _The Mummy!_ (1), _The Time Machine_ (3, the best at the very start of the book), _The War of the Worlds_ (4, spread through the book) and _A Martian Odyssey_ (1, about three quarters through). Chapter names run along each lane. The machine of _The Time Machine_ is met in its first chapters, and the Martian machines turn up throughout _The War of the Worlds_.

![Positions for "a machine that thinks": five lanes, each with its results as numbered pins at their place in the book, with chapter names along the bottom.](images/observe-positions-machines.webp)

**Theme** (above the chart) traces one region along every source. It is not the same as **Theme words**, which finds words. Pick a region and a thin coloured band appears under each lane: where that region's passages sit, from the start to the end of the source, so a theme's arc through a book is visible at a glance. Where the band is full, nearly everything there belongs to the theme; where it is empty, none of it does. The number of the theme's passages in a source shows when you hover its band. Chapter marks stay. Choose **Theme: none** to remove the bands. **Colour: map region** tints the result pins by region as well.

**Example 2: where does the society region run?** Choose the region "women · social · people" and the lanes of _Herland_ and _Looking Backward_ fill from end to end with the band, because almost all of those books is about society, while the adventure books show only small bumps. The region is a theme of books, not a scene: you can read at a glance which books are made of it.

![Positions with the theme "women · social · people": the bands under Herland and Looking Backward are full from start to end, and thin under the adventure books.](images/observe-positions-theme-women.webp)

## The Overview

**Overview** (next to 3D and Positions above the map) is a flat map of every passage, arranged by similarity like the 3D map's **Similar together**, with the **regions** of the database drawn as outlines and named. A region is a crowded area of the map: passages about the same thing. Speculate finds them in the background, right after the arrangement (the same status card shows the work and its progress; a database with fewer than 50 passages has none).

- **Names.** Each region is named by the words that set its passages apart from the rest of the database, such as "machines · bodies · repair". Common words such as "the" or "was" are ignored, and plural and singular count as one. A name is a hint, not a title: read the example passage under it (hover the region's name) before trusting it.
- **Zoom for detail.** Zoomed out you see a few large regions. Scroll to zoom in and the large regions split into the smaller ones inside them, each with its own name and outline. Names never overlap: when two would collide, the smaller region waits until there is room.
- **Move.** Drag to move the map, scroll to zoom toward the pointer, arrow keys move, plus and minus zoom, R resets, and [ and ] step through results. Hover a dot for the same card as on the other maps; click it to select it. Results are numbered markers, exactly as in 3D.
- **Select a region.** Click a region's name, or the empty space inside its outline. Its passages become the current results, most central first, up to the 100 a group can hold, and the rest of the map steps back. Query shows "region: machines · bodies · repair". From there everything on the results bar works: **Save group…** keeps them as a [paragraph group](/wiki/groups) and **Open in Compose** saves and opens them. A region bigger than 100 passages is saved as its 100 most central ones. A region is chosen by clicking, not typed, and it is not added to the query history, because region numbers change whenever the arrangement does.
- **Colour: map region** tints every dot by its large region (the largest region first, in the same inks as sources); a legend under the map names them. It colours the 3D map, the Overview and the position chart, and it replaces any field colouring (one **Colour by** menu holds both). Filters dim the other sources in the Overview too.

**Example 1: the five regions of the sample.** Zoomed out, the sample falls into five large regions: "women · social · people" (4,639 passages), "heart · thought · eyes" (4,061), "warriors · great · planet" (4,010), "sea · water · sun" (2,640) and one named for a book, "mostly _The Mummy!_" (2,594): that novel's names and way of writing set it apart from everything else. Scrolling in splits them into smaller regions: "trees · door · saw", "tell · know · asked", "comet · warriors · planet" and others.

![Scrolling in on the Overview: the five large regions split into smaller named ones as the map grows.](images/observe-overview-zoom-anim.webp)

![The Overview zoomed in on the middle: smaller regions are named, such as "tell · know · asked" and "trees · door · saw".](images/observe-overview-zoomed.webp)

**Example 2: reading a region.** Click "sea · water · sun". Its 100 most central passages become the results, led by Captain Nemo's talk of the Mediterranean in _Twenty Thousand Leagues under the Sea_ (0.88), and the passages panel lists the words that mark the region (see Distinctive words below): sea, water, captain, sun, land, ocean, island, boat, comet, ice. Words you might not expect are there too: captain, comet, ice.

![The region "sea · water · sun" selected on the Overview: it is outlined in lime green with its 100 passages as markers, and the panel lists its distinctive words.](images/observe-region-selected.webp)

![Clicking a region's name: its passages become the results and the rest of the map steps back.](images/observe-region-click-anim.webp)

Regions come from the same arrangement as the map, so they change only when the passages in a database do. A region is found where the map is crowded. When a database's map is one big crowd, so that crowded areas alone would give a single region, Speculate looks harder: it blurs less, and if that is still not enough it splits the map itself into a handful of neighbouring regions (a few large ones, more when zoomed in). Very small databases keep one or two regions. Two regions never share a name; when their best words match, the smaller one is named by its next words, or numbered ("sea" and "sea 2").

The example passage in a region's hover card is its **central passage**: the one that most other passages in the region point to as a neighbour (PageRank on the graph of nearest neighbours), so it is the most typical passage rather than the one nearest the middle of the outline.

### Distinctive words

Whenever something is selected, the passages panel shows **Distinctive words**: the words that selection uses more than the rest of the database. The selection is a saved group you opened, a region you clicked, the passages the Filters leave, or, when none of those is on, the results of your search. Before anything is searched or selected, a short note in the same place says so. Each word shows how often it is used there; hover it for the count elsewhere. The list is built the way region names are (common words ignored, plural and singular counted together), but ranked by how clearly a word marks the selection, so one use of a rare word does not beat many uses of a telling one.

- For the results of a search the words are shown only, not clicked: a click would run the search again over other passages, not narrow the ones you see. To narrow a search, use Must contain.
- **Click a word** (a region, the Filters or a group) to keep only the passages that carry it, inside the same selection: the search becomes Must contain with that word, and a chip shows it. Click more words to require all of them; click a word again to let go. The list still describes the whole selection, so it does not shrink as you click.
- **Save as group** saves the passages that carry the picked words (the results you see, up to 100) as a [paragraph group](/wiki/groups).
- A word counts its plurals too, but a click matches the form shown: "machines" finds the passages that say "machines".
- This is different from the **Distinctive passages** search under More, which finds _passages_ that set chosen sources apart. Distinctive words lists _words_ for a selection you already have.

**Example: what do the "utopia" passages say?** Open the saved group _Utopias: a society with no want_ (from the panel or from [Groups](/wiki/groups)). The distinctive words are society (21), poverty (12), equality (7), charity (7), wealth, class, labor, education, nation, selfishness. In a read-only group the words describe it; on a region or a filter, click one to keep only the passages that carry it.

### What is missing under a filter

With a source filter on and the regions ready, the Overview names what the filter leaves out. A region with no passage left is greyed, keeps its name and adds "not present"; a region far smaller than its size would lead you to expect says "less than usual". The expectation is simple: if the filter had nothing to do with themes, each region would keep the same share of the passages that remain as it has of the whole database. Speculate only says so when about ten passages were expected, so a small region that happens to be empty is greyed but not called missing. The passages panel lists these under **Missing under the filters**, each with **Read without the filter**, which clears the filters and selects that region so you can read what the filtered sources avoid. Must contain is not part of this: it changes with every search.

**Example: what do the 1890s books avoid?** Filter to the 1890s (see Filters below). The Distinctive words are all Mars and machines: martians (492), earth (490), planet (275), mars (270), machine (178), heat, ship. The Overview greys "women · social · people": 314 of its 4,639 passages remain where about 764 were expected. The 1890s books of the sample (_The Time Machine_, _The War of the Worlds_, _Edison's Conquest of Mars_ and _Omega_) are about worlds and engines, and keep away from society and the heart.

![The Overview filtered to the 1890s: "women · social · people" says "less than usual", and the panel lists the words and the regions the filter leaves out.](images/observe-filter-overview-1890s.webp)

## Group by theme

By default a map gathers passages by book as well as by subject, because every book has its own flavour: names, places, a way of writing. **Group by theme** sets that flavour aside, so passages gather by what they are about rather than by which book they come from. It is a switch in the map toolbar (a sparkle button when the toolbar is narrow), described as "set each book's own flavour aside".

- It is off by default. Switch it on and the map is arranged again, with its own regions; switch it off and the earlier map comes back.
- It changes only the arrangement and the regions. Searches still rank by the real meaning.
- It needs at least two sources. With one, the button says there is nothing to set aside.
- The first time you use it on a database, Speculate works the arrangement out in the background and a status card in the corner of the map shows what it is doing and how far it has got. On the sample it took about 40 seconds. The map is empty with the words "Working out the regions…" until it is done, and your results and selection stay. When it finishes the card says "Grouped by theme", and the Overview has updated.
- A region you chose by clicking is not kept when the arrangement changes, because its number is only meaningful in that arrangement.

![The card in the corner of the Overview while the arrangement is worked out: "Grouping passages by theme and naming regions…" with a progress bar.](images/observe-map-job-card.webp)

**Example 1: what do the 1890s books share once each book's flavour is set aside?** Colour the map by decade and look at a search for `the Martians` first with the switch off. The map is a patchwork of single-decade islands: the 1820s (teal) in the top left, the 1870s (orange) at the upper right, the 1890s (green) in one patch at the right where the Martian results sit, the 1910s (blue) at the lower left. Books, not themes, make the islands.

![The Overview coloured by decade with Group by theme off: each decade forms its own islands, because a book's flavour keeps its passages together.](images/observe-colour-decade-plain.webp)

Switch Group by theme on. The islands mostly dissolve into a mixed map with three regions, "water · sea · sun", "know · man · asked" and "father · love · life", and the decades are spread through all of them (a few single-decade islands remain).

![The Overview coloured by decade with Group by theme on: the decades are mixed through the three regions.](images/observe-colour-decade-themed.webp)

Now filter to the 1890s again. With the flavour set aside, the 1890s passages crowd "water · sea · sun" and "know · man · asked" and keep away from "father · love · life": 170 of its 5,133 passages remain where about 845 were expected. So what the 1890s books of the sample share, once the Martians are set aside as one book's flavour, reads as a world of water, sea and sun and of looking and knowing, with almost no family.

![The Overview filtered to the 1890s with Group by theme on: "father · love · life" is listed as "less than usual", 170 of 5,133 passages where about 845 were expected.](images/observe-group-by-theme-1890s.webp)

**Example 2: what does one book avoid?** With the switch on, filter to one author and read **Missing under the filters**: it tells you which themes of the whole library that author's books barely touch, with a **Read without the filter** button for each, so you can read what they avoid. Without the switch the same list tells you mostly that a book is unlike the others.

If you want the same effect in the vectors themselves, a database can also be built with **Hide names** or **Also embed for clustering**. See [Databases and embedding](/wiki/databases).

## Filters

**Filters** (above the map) draws one small bar chart for each field your sources carry: author, tag, and every metadata field you have filled in (year, region, gender, subgenre, and so on). A year becomes decades, a number becomes ranges, and a field with many values shows the commonest and folds the rest into **Other**. Sources with no value are counted as **Not set**.

- A faint bar is every passage with the value; the solid bar is the part that also passes the other fields' filters. Click a bar to choose it, click again to take it off.
- Values inside one field combine with **or** (1970s or 1980s); different fields combine with **and** (1970s and women). **Clear** empties one field, **Clear all** the lot.
- What is chosen shows as chips under the query bar ("decade: 1890s"). The filters restrict the search itself, so the best N passages come from the sources that are left, whether you use Per source or Spread out. The map dims the passages of every other source, in 3D and in the position chart.
- Select a passage on the map and each bar gets an accent line: the share of the selection that carries the value.
- Back, Forward and History bring the filters back with the query.

![Filters open on the sample: Author, Country and Decade as small bar charts, with the 1890s bar chosen and the other bars showing what is left.](images/observe-filters-1890s.webp)

![Choosing the 1890s in Filters: the chip appears, the map dims the other books and the distinctive words update.](images/observe-filter-click-anim.webp)

**Example 1: the 1890s.** Click the 1890s bar in Decade. The chip "decade: 1890s" appears and the Author chart shows what is left: 1,052 passages by H. G. Wells, 1,326 by Garrett P. Serviss and 576 from _Omega: The Last Days of the World_; in all, 2,954 passages. Run a search and the best ten come only from those books.

**Example 2: two fields at once.** Add the Author bar "H. G. Wells" to the 1890s: the two fields combine with **and**, the chips show "Author: H. G. Wells" and "decade: 1890s", and 1,052 passages remain, all of _The Time Machine_ and _The War of the Worlds_. The Distinctive words of the filter are now the Wells of that decade: martians, machine, pit, road, black, brother, hill, smoke, cylinder.

![Filters with two fields chosen: Author H. G. Wells and decade 1890s leave 1,052 passages, the chips show both, and the panel lists the words and the regions the filter leaves out.](images/observe-filters-two-fields.webp)

The charts read the **current** details of your sources, so fixing a typo on the Sources screen needs no re-embedding. The result cards keep the title the passage had when it was embedded, and sources in the trash are left out of the charts. To fill in many sources quickly, select them on the Sources screen and choose **Edit metadata** ([Sources](/wiki/sources)).

## Must contain

**Must contain** (under the query bar) keeps only passages that contain a word or phrase, then ranks those by meaning. **Word** needs every word you type, as whole words in any order; **Phrase** needs them next to each other. Case, punctuation and curly apostrophes do not matter. Press Enter to apply it; it shows as a chip, is saved in History, and the word is underlined in the result cards. If nothing contains it you get an empty list, not an error. While Must contain is on, the panel's Distinctive words describe the filtered passages.

**Example 1: a word.** `a machine that thinks` must contain the word "brain": the machines of the first search give way to _The War of the Worlds_ ("a Martian sit within each, ruling, directing... much as a man's brain sits and rules"), _Mizora_ ("a land of brain workers") and _Edison's Conquest of Mars_ (the part of the brain that "imparts courage"). The distinctive words of the passages that carry "brain" (the word itself, 180 uses) are body, faculties, apoplexy and nerves.

![Must contain "brain" on the search "a machine that thinks": the word is underlined in each result and shown as a chip.](images/observe-must-word.webp)

**Example 2: a phrase.** `a storm` with the phrase "the open sea" finds the passages that say exactly that, then ranks them by how much they are about a storm: Walton's ship in _Frankenstein_, the lagoon in _The Last Man_ and the Nautilus in the Arctic.

![Must contain the phrase "the open sea" on the search "a storm": each result carries the phrase, ranked by meaning.](images/observe-must-phrase.webp)

## Colour by a field

The **Colour by** menu in the map toolbar offers rank, source, region, each saved label and each source field. A source field that happens to be called "source" reads **Colour: source (detail)**, so the two are never mixed up. Choosing a field colours the 3D map, the Overview and the position chart by the colour of each passage's source value: decades for a year, and so on. With more values than the palette has colours you see the commonest and **Other** (past twelve values with the twelve riso inks, past seven with an eight-colour palette). The legend lists the values with their passage counts, even before you run a search; click one to filter by it, click again to undo. A source with several values (two authors) takes the colour of its first. The choice is remembered for each database.

Decades and years are the exception: they keep their order in time and every one has a place. When there are more of them than the palette has colours (the sample has nine decades, and an eight-colour palette), the colours become a ramp from the first colour to the second, so neighbouring decades look alike and you read the order instead of the identity.

**Example 1: decades.** The map above, coloured by decade, shows the legend underneath: 1660s (129 passages), 1810s (722), 1820s (3,843), 1870s (1,896), 1880s (1,565), 1890s (2,954), 1900s (1,861), 1910s (4,607) and 1930s (367). Click 1890s in the legend and the map filters to them.

**Example 2: by source.** `Colour: source` gives each book its own ink, and the legend lists the books in order with how many of your results each has (for `the Martians`: two each from _A Princess of Mars_ and _Edison's Conquest of Mars_, and "+ 15 more" to open the rest). With more books than the palette has colours the inks repeat, and the legend marks the second lap with stripes.

## Map appearance

The **Appearance** button above the map changes how the 3D map, the Overview and the Positions view look. Changes show live on the map. The choice is remembered between sessions and shared by all the views, the legend and the passage bars. Under each heading the panel says what the setting colours and whether you can see it right now ("Colours search results by rank. Run a search to see it").

![The Appearance panel: four category palettes (Riso inks, Easy to tell apart, Earth, Strong), the background choices and the outline colour, with the colour-blind-safe palette chosen.](images/observe-appearance-panel.webp)

- **Category colours.** Four palettes for everything **Colour by** paints: sources, a field, a decade or the map regions. **Riso inks** are the twelve inks of the zines, bright and varied. **Easy to tell apart** is eight colours chosen to stay apart for the common kinds of colour blindness and is marked **Colour-blind safe**. **Earth** is muted and natural. **Strong** is saturated, with the most contrast.
- **Background.** The colour behind the map: **Default**, **Paper**, **Mist** or **Dusk**, each tuned for the light and the night theme.
- **Region outlines.** The **Outline colour** of the regions in the Overview, a preset or your own.
- **Result gradient.** Eight ready-made gradients (Blue, Ember, Forest, Violet, Lagoon, Rose, Sunrise and Graphite), each tuned separately for the light and the night theme so the best result is always the most prominent. Pick **Custom** to choose the colour of the best and of the last result yourself. It colours search results by rank, and a **Colour by** setting takes over from it.
- **Axis colours.** The two ends the faint points are tinted with after an axis query: five pairs, or your own.
- **Marker shape.** Circle, square, diamond, triangle, hexagon or ring for the numbered result markers.
- **Marker colours.** The hover ring, the selection ring and the plain points each have preset colours first, then **Default** (follow the theme) and a custom colour: type a hex code or use the colour well. A custom colour that is hard to see on the current theme gets a note.
- Numbers on markers always turn black or white, whichever reads better on the colour behind them, so they stay legible with any gradient.
- **Reset to defaults** puts everything back.

**Example 1: colour-blind safe books.** Colour the map by source and choose **Easy to tell apart** with the **Dusk** background: the books take eight colours that stay apart for most colour blindness, against a dark blue-black ground. With 21 books the eight colours repeat, so use the legend, not the colour alone, to name a book.

![The Overview coloured by source with the Easy to tell apart palette on the Dusk background: each book has one of eight colours and the legend names the first six with their result counts.](images/observe-appearance-safe-map.webp)

**Example 2: nine decades.** Choose the same palette and Colour by decade: the nine decades no longer have nine colours, so the colours turn into a ramp from gold to dark blue and neighbouring decades look alike. For nine or more categories the twelve Riso inks are the better choice; for few, the safe palette.

## Result cards

Each result shows the matching words. Move the pointer over a card (or select it, or tab into it) and a small set of icons appears at its top right. The card does not change size. Hover an icon for its name. From a card you can:

- **Show context** to read a little of the passage before and after it. The passage itself is marked, and a note says when it is the first or last of its source. For the best result of `the Martians` (a night in _The War of the Worlds_ when the Martians are "hammering and stirring"), the context adds the sentence before, about the fever of war that had yet to develop, and the soldiers deploying around the common after it.
- **Locate on the map** to find the passage on the map and chart.
- **Find related** passages.
- **Like** or **Not like** it, to use it as an example in Like these, not those.
- **Exclude** it from the results.

![The first result of the search "the Martians" with Show context open: the passage before it, the passage itself marked, and the passage after it, with the card icons at the top right.](images/observe-card-context.webp)

A second use: in the Outliers search above, **Exclude** the chapter list (the first result) and it drops out of the results; if you then save the results as a group, the group is the top results minus the excluded one. **Locate on the map** on any card finds its dot, and **Find related** searches for passages near it.

## Going back to a query

You should not have to retype a query to return to it.

- **Back** and **Forward** (the arrows under the query bar, or [[Alt+Left]] and [[Alt+Right]]) step through the queries you have run in this session. They do nothing while you are typing in a field.
- **History** lists the queries you have run in this database: **This session** first, then **Earlier**, newest first. Each row shows the type, the whole query, the database, how many passages came back and when. Search the list, pin a query to keep it, or remove it. The list keeps the last 200 per database, and it covers every type of search, including the passages you had picked for Like these.
- One click on a query puts everything back: the type, the fields, the number of passages, Per source and Spread out. Results you have already seen come back at once; otherwise the search runs again. Running the same query again moves it to the top of the list instead of adding a copy.

![The History panel: this session's queries, newest first, each with its type, query, database and the number of passages.](images/observe-history.webp)

**Example 1: come back to a search.** After a storm search and a few others, open **History**, search for "storm" and click the row: the type, the words and the 10 passages are back, as they were, with no waiting. **Example 2: keep a search.** Pin the Martian query: it stays in the list after the 200-query limit has pushed the others out.

## Saving a group

Save the current results as a [paragraph group](/wiki/groups) with the **Save group…** button above the map or the save icon at the top of the passages panel. A group is exactly the top results of one query minus anything you excluded, and it cannot be changed afterwards. Results from clicking a region in the Overview save the same way (at most 100 passages). Compose uses groups as its word supply.

The dialog lists every passage with a tick: untick the ones you want to leave out, name the group and give it a description if you like.

![The Save as paragraph group dialog for "grief at sea": the name, the description and the ten passages with ticks.](images/observe-save-group.webp)

**Example 1: a trimmed group.** Search `grief at sea`, choose **Save group…**, name it "Grief at sea", untick the third and the ninth passage and save: the toast says "Saved 'Grief at sea' with 8 passages" and adds it to the project, and it appears in the panel under **Saved groups from this database**. **Example 2: a region.** Click a region on the Overview and save: you get its 100 most central passages as a group, ready for Compose. See [Groups](/wiki/groups).

## Compare

Compare is a board of up to 9 cards. Cards can be queries, the current results or saved groups. Drag, resize and collapse them; Speculate remembers the layout. **Show overlap** marks passages shared between cards and opens the overlap table. The side panel previews the top passages before you add a card. Each query card has a **Save as a group** icon and an **Open in Compose** icon in its header, the same as the results bar in Explore: saving asks for a name, and Open in Compose saves the card's passages as a group first (asking once) and then opens it. A card that already is a saved group opens in Compose at once. Both icons wait until the passages have loaded. A long passage is clamped with **Show more** only when it would hide more than one extra line; a passage one line past the clamp is shown whole. **Pin to compare** on the results bar adds the current results as a card, and **Tidy up** lines the cards up.

**Example 1: three kinds of sea.** Pin `the sea`, `a storm at sea` and `grief at sea`, then switch to Compare and turn on **Show overlap**. The first card is Captain Nemo's praise of the sea; the second is storms in _Mizora_ and _The Last Man_; the third is Nemo weeping at a death. One passage appears in two cards, in blue: the sailor's splash in _The Last Man_ ("Suddenly I heard a splash in the sea") is both a storm and a grief.

![The Compare board with three cards, the sea, a storm at sea and grief at sea, and Show overlap on: a passage from The Last Man is marked "also in C" in the storm card.](images/observe-compare-overlap.webp)

**Example 2: how different are they?** **Overlap table** gives the numbers: "the sea" shares nothing with "a storm at sea" (Jaccard 0.00), and each shares one passage of nineteen with "grief at sea" (0.05). Words that look alike (all three say "sea") find different paragraphs.

![The Overlap between cells table: A and B share 0 of 20 passages, A and C share 1 of 19, with the note that two passages appear in more than one cell.](images/observe-compare-table.webp)

If a search fails, see [Troubleshooting](/wiki/troubleshooting). Next: [Groups](/wiki/groups).
