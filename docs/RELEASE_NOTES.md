# Speculate 1.1.0

A new look and a round of fixes. It also contains every fix listed under 1.0.1 below, which was never released on its
own. Projects, libraries and `.speculate` files from 1.0.0 open unchanged.

Speculate is now free software: the code is under the GNU GPL v3.0 or later, and its own icons, sounds, docs and
pictures under CC BY 4.0. The licences ship in the package's `licenses` folder and in Settings > About.

**A new look**
- **Signal:** near-black and warm white with violet and acid green, square corners, no paper grain. Screen titles and the
  wordmark are set in Archivo Black, labels in mono capitals. Dark is the theme on a new install; Light and System are
  still in the top bar.
- The wordmark glitches once on start and on hover. A hidden sidebar leaves a thin strip with its **Show sidebar**
  button, so it no longer lies over a screen title.
- **Every Wiki picture and every README picture was retaken** in the new look, and their captions follow what the app
  shows now.

**Compose**
- **Save as variant makes a whole copy:** the marks, the source of every swapped word, the history and the themes. A copy
  placed in a zine shows what Compose showed, and **Revert** on a copy goes back to the original poem.
- **Effects chosen just before leaving Compose** (or just before Save as variant or Add to zine) are stored.
- **Swaps draw on every word of a group's passages**, the most distinctive first within each passage, and **All
  candidates** reaches every word, not only the first 500.
- **Keep the form** makes a form by rule only for a word the dictionary does not know at all, so a comparative such as
  *dearer* is no longer turned into *dearered*. A lemma cut in the wrong place (*unrecommende*) is corrected.
- **A misregistered highlight stays under its word.** Misregistration stretches the block, rounded block or ink bleed
  toward its offset instead of sliding it, so on a dark page no letter is left on the bare paper.
- **The toolbar stays on one row:** it drops its labels for icons before a long group name or the Effects panel would
  make it wrap. In the Effects panel a number that does not fit moves under its label instead of splitting a word.

**Observe**
- **Distinctive words for search results**, not only for saved groups and regions.
- **Region names on the 3D map sit on a plate** in the page colour, so they read over the densest part of the cloud.
- **Compare cards show the whole query**, on up to two lines.

**Zines**
- **A Riso zine prints in its own inks.** Colours set in Compose (an orange ink bleed, say) are mapped to the nearest of
  the zine's inks in the studio, the reader PDF and the Export preview. In the separations, a plate that does not carry
  an effect's ink no longer gets its grain or shadow, which printed as a light screen under the swapped words.
- **Picking a composition** for a frame pins its newest version.

**Reliability**
- **Restoring a backup, publishing a zine and swapping the library folder** wait and try again for a few seconds when
  Windows briefly holds a new folder (the search indexer or an antivirus scan), instead of failing with *Access is
  denied*.

# Speculate 1.0.1

A bug-fix release. Projects, libraries and `.speculate` files from 1.0.0 open unchanged.

**Zine Studio**
- **Delete on a frame never deletes the page.** The page strip only takes Delete when no frame is selected, and clicking
  the canvas moves the keyboard off the strip.
- **Word styles show on a poem that has a Context.** Choices in the Effects sheet now apply after **Add context** instead
  of sitting under the frame's own effects.
- **A Context that pushes the poem past its frame says so**, with a **Fit text** button that fits it again.
- **Typing over a selection (Ctrl+A) keeps the text's style:** font, size, colour, bold and the paragraph alignment.
- **Layers:** the eye and lock sit apart from the row and show on hover or keyboard focus; hiding a layer says so, with
  **Undo**.

**Observe**
- **Clicking a region's name on the 3D map selects the region**, as in the Overview, instead of the dot behind the label.
- **Group by theme and the layout switch glide the points** to their new places over about three quarters of a second;
  with Reduce motion on they jump.
- **The first Group by theme is faster.** The neighbour lines between points now pick the k nearest per passage instead
  of sorting every row: about 18 s down to 2 s for 18,000 passages. The layout itself is unchanged, so existing maps and
  regions keep their places.

**Packaging**
- A window saved as maximized no longer appears during a hidden run, and the release smoke test uses its own settings
  folder.

# Speculate 1.0.0

**A new Welcome screen, and a sample project to open**
- **First start:** Welcome is now the title, one line ("Read across your library. Make poems and zines from it."), and two
  equal cards. **What's in a Sci-Fi Poem** is a ready-made project (21 books, 36 poems: a map, poems, a zine) with
  **Open the sample**; **Start with your own texts** lists the formats Speculate reads (EPUB, PDF, DOCX, TXT, MD) with
  **Import**. A quiet **How it works** link opens the Wiki's Getting started article. The three-step row is gone.
- **Open the sample** imports the project that comes with the installer the same way as any `.speculate` file, with
  progress in the dialog and in Jobs, makes it the active project and opens its map. If you already have it, it simply
  opens that project; nothing is imported twice. A build without the sample says so and the button stays off.
- On a first start, while Speculate is still starting its engine, the button reads **Getting ready…** and waits, instead of
  answering a quick click with "The local engine is not ready".
- **Welcome back** shows only your recent items under Continue. The Projects list moved out of Welcome (it stays on the
  Projects screen). Clicking the Speculate title still opens it.

**The Wiki is up to date, with pictures**
- **Every article now matches 1.0.0.** The Wiki covers project files, the passage preview, Word and Markdown imports, Group by
  theme, palettes, the axis strip, the language tools in Compose, Theme words, saved labels, Steer by theme and the drift
  meter, build options, zines in projects, the new Welcome, the Escape rule and the theme button. Getting started no longer
  says the Welcome page repeats the first steps.
- **Six new articles:** The sample project, Project files, Previewing passages, Theme words and labels, Language tools in
  Compose and Steering swaps by theme.
- **Worked examples with pictures for every feature.** Each article was rewritten by using the app on the sample project:
  a real question, what was done, what came out and what it shows (which words make the women's utopias distinctive,
  where the decades fall under Group by theme, a London poem reworked, steered toward machines and printed as a two-ink
  riso zine). **187 high-resolution screenshots and 28 short animations**, all taken from the packaged app, bundled with
  it (32 MB, WebP), loaded only when you scroll to them, and enlarged with a click. Every picture has alt text; an
  animation can be paused. A picture can only be one of those bundled files; a web address or any other target is shown
  as its alt text and never loaded.

**The keys you already know**
- Ctrl+Z, Ctrl+Y (or Ctrl+Shift+Z), Ctrl+X, Ctrl+C, Ctrl+V, Ctrl+A and Delete work the Windows way everywhere: a text box
  edits its own text; elsewhere they act on the space and its selection, wherever the focus is. In Sources, Collections,
  Databases, Texts, Groups, Projects, Zines and the Trash, Delete moves the selected items to the Trash (Ctrl+Z brings them
  back) and Ctrl+A selects every row. Compose's undo works with the Effects drawer open, and in Observe Delete removes a
  focused Compare card or label example.

**Ten zines in the sample project**
- The sample now carries ten zines made in Speculate, each showing different parts of Compose and the Zine Studio:
  *The Machine Tyger*, *Signals from Mars* (two-ink riso, Goble's *War of the Worlds* plates), *Herland Field Notes* (16
  pages, poems facing their source passages), *The Last Person Alive* (a 120 x 150 mm night zine) and *Machines and
  Apparatus* (three-ink riso with Edison's patent drawings), and five in a black, violet and acid-green glitch style:
  *Broken Monument*, *Glitch London*, *Eldorado 404*, *Realms of Noise* and the 8-page mini booklet *Ozymandias 404
  Mini*. Every picture is public domain or CC0 and is credited in its zine.
- Fixes found while making them: a poem with an epigraph no longer opens on a page holding only the epigraph; the project
  export names a version in the Trash and offers to remove it from the project; the riso preview note shows its dash;
  the export dialog previews poems correctly; several selected frames can be rotated from the Inspector; drawing a line
  or shape next to a selected frame works; **Poem part** places a long poem across frames at its page breaks; the riso
  colour picker says why it offers only inks.

**Notes before release (R12)**
- **Context frames line up with their composition.** While **Level with the composition** is on, each row sits level with its sentence wherever the Context stands on the same page or the facing page, drawn at the poem's size; on another spread it flows and says so.
- **Effects: Composition and Context tabs.** The Effects panel has two tabs. **Context** gives the source passages the same
  full range as the changed words: box, border, shadow, misregistration, skew, jitter, wobble, bleed, grain, roughness,
  blend and overprint, drawn by the same code in Compose and in zines. Controls that do nothing for a style are greyed out
  with the reason. Alignment from the panel is kept; struck ghosts, citation numbers and margin ticks redraw when any
  setting changes; the ghost opacity slider works across its range; riso misregistration with Keep text tidy makes room
  instead of being capped. Passage opacity now also reaches the source underline, so the default underline draws at 60 %.
- **Right-click a highlighted phrase** for its part-of-speech structure ("adjective noun"), how many similar structures
  there are, and steps through them.
- **The formatting bar stays put** at the top of the sheet in Compose and in the studio toolbar, instead of floating over the
  text; selecting text in swap mode no longer opens a broken bar.
- **Zines:** "Composition" and "Context" frame labels are small and in ink; selecting a frame no longer paints its words
  pink. Context sentences stay lined up when a frame moves to another page or spread. Margin numbers and ticks get room
  inside their frame, so they are never clipped and they print. Saving in Compose refreshes the zine's copy; Add context
  uses the look you see. **Add on facing page** pressed again selects the Context already there. Riso separations put every
  colour on its own ink's plate (the pink plate used to come out blank). Typing straight after double-clicking a text box
  keeps every letter.
- **Observe:** a small card in a corner of the map says what it is doing while Group by theme or a first UMAP arrangement
  is computed. Colouring by a field with no search shows its key. Distinctive, Outliers and Bridges no longer warn about
  weak matches, which are normal there.
- **Compose:** page references such as "p." and roman numerals are no longer offered as swap words; the first steered
  click shows "Finding words that lean toward …" while it works; the History sheet no longer scrolls sideways.
- **Library and Settings:** **New** sits in the same place in every space. Under a project filter the headers say "4 of 36
  texts". Empty trash names each item it keeps and what uses it, and deleting a group a poem uses says so. Back up shows
  it is busy. The Data note says correctly which source files are in a backup (copies in the data folder are; files
  referenced from your own folders are not). The engine banner says "Restart the engine", matching its button. Export jobs
  no longer count past their total.
- **"A new theme"** in Theme words starts from a blank form.

**Smaller changes for 1.0.0**
- **New items join the project you are filtering by.** While the library is filtered to a project, a text, database, group,
  poem or zine you create joins that project, and a note says "Added to <project>". Importing a project file and opening the
  sample don't add anything to another project.
- **A project file can carry its prepared theme words.** **Include prepared theme words** is in the export dialog, and it is
  on when the project has a saved theme. The sample project carries them, so its saved theme opens in seconds instead of
  minutes.
- **Swap candidates in Compose no longer run out.** Next and Previous go round the candidates without stopping at the last
  one, and a run of swaps on one word is a single undo step.
- **Regions on maps with one big cluster.** When one region would hold half the map or more, Speculate splits it further,
  so the sample's map now shows five named regions, such as "sea · water · sun", instead of one.
- **Clear search results on the map.** The search bar has a clear button that takes the results off the map.
- Observe's **2D** view is now called **Positions** (where passages sit along each source, and how well they match).
- **Text that doesn't fit in a zine frame:** when a Context frame has more passages than its page can hold, a note offers
  **Show the first N passages**, and the frame's **Passages shown** setting can be changed later.
- Imported projects show the date of the import as their "added" date, and the database description updates when the
  database is rebuilt.
- Closing Speculate while its engine is still starting now ends the engine, instead of leaving it running.
- A drop-down list closes on any click outside it, even straight after it opens.

**Fixes**
- **Projects with Markdown or Word sources now open on another computer.** They could be exported but were refused on
  import ("a kind of source this version cannot open"). A project file now brings back every kind of source Speculate can
  read, and the two lists can no longer drift apart. Project files made earlier open too.
- **Project files say which version of Speculate saved them** (they said 0.10.0 on 0.11.0), and the suggested file name
  drops apostrophes instead of turning them into hyphens: "What's in a Sci-Fi Poem" is "whats-in-a-sci-fi-poem".
- **Project Gutenberg's licence, credit lines and terms are left out when you import a book**, as the 0.9.1 notes said.
  A closing "Full Project Gutenberg License" section, "Credits: Produced by ..." lines, a transcriber's note and the
  licence's terms were being kept, and identical passages in several books stacked up as outliers on the map. They now
  start out left out, with a reason, for EPUB and TXT, and you can include any of them again in Preview passages.
- **Preview passages opens at the top** of the book each time, not wherever the last preview was scrolled to.
- **A Markdown source reads the italic poet line** under its title ("*Poet*" or "_by Poet_") as the author, as a Markdown
  text always did, instead of keeping it as a passage.
- **The Theme words estimate is a real one.** It counts the words the way the preparation does and uses the speed of real
  runs (about 27,000 words in 3 minutes on a typical setup), instead of promising about a minute for what took three.
- **A zine can be put in a project.** The Zines detail panel has a Projects section with **Add to project** (and removes it
  again), the zine's right-click menu has **Add to project…**, and a selection of zines has **Add all to project**. A zine
  in a project travels in the project's `.speculate` file, with its pictures, and comes back on import.
- **Review imported texts** shows the new title or author in the row as soon as you change it, not the old one.
- **Colour by** in Observe no longer lists "source" twice when one of your source details is called "source": the detail
  reads **Colour: source (detail)**.
- **Compose** remembers the group you chose if you leave before the first swap. Its theme button is now **Steer by theme**,
  so it is no longer confused with the app's Light/Night **Theme** toggle. A long query or book title in the passages panel
  is shortened with an ellipsis, so the panel no longer runs off the right edge at 1280 px or 1100 px.
- Observe's **database list** closes when you choose, on Escape and on a click outside.
- **The zine Cover layout**: its rule line sits between the title and the subtitle and no longer runs through the
  subtitle's first line, however many lines the subtitle has.

# Speculate 0.11.0: words and labels from the meaning-space, swaps that lean toward a theme, and new ways to build a database

**Back up first: after 0.11.0 upgrades your data to schema version 12, 0.10.x can no longer open it.** Use **Back up to
.zip** in Settings before you install.

**Theme words (Observe)**
- A new **Theme words** view beside Passages. Define a theme from the top passages of a search, from phrases you type
  (8 to 12 work best), or both, against a contrast ("plain everyday writing" unless you choose another). A badge says how
  steady the theme is; a single phrase is always marked wobbly.
- Three lists, each with its own plain heading: words that **sound like the theme**, words **used where the theme is**,
  and words that **stand out in the top passages**. Each word shows how often it is used, in how many passages, and where
  it ranks among your library's words; click it for its passages and for the same word in other books. Words used only
  once are behind a switch, and names are marked rather than removed.
- **Most <theme> words in <book>**, with an honest "Nothing much in <book> reads as <theme>" when the match is weak.
- **Which words?** on a top passage shows the words that make it read as the theme.
- **Words on the line**: on the axis strip, words sit along the axis at their own score.
- Project Gutenberg licence pages and front matter are left out of every word list. The first time, a library's words are
  prepared once in the background (about 9 minutes and 80 MB for 48,000 words).

**Saved labels (Observe)**
- Tick passages "like these" and "not these" and save them as a label, or start one from a book tag or detail. Every
  passage gets a rank you can colour the map by and filter with. The top and bottom 10 passages can be added to the label
  as you read. The label says how many examples it has and when it is still rough, and asks for counter-examples.

**Swaps that lean toward a theme (Compose)**
- The new **Theme** button: pick a saved theme or label, or type phrases, and switch on **Lean swaps toward this theme**.
  Clicks and the candidate list then favour words that fit it. With it off, a click is exactly as before.
- **The drift meter** compares how far the poem has moved toward the theme with what random swaps of the same size would
  do. Until the movement is clearly bigger, it says "No clear movement yet"; then it names the swaps that did the most.

**New ways to build a database**
- **Hide names** (off unless you choose it): names of people, places and groups are replaced with neutral words before
  embedding, so the map groups passages less by who and where. Passages always show their real text.
- **Clustering vectors**: a second set of vectors, made with the model's clustering instruction, arranges the map and its
  regions; searches keep using the usual vectors. Building takes about twice as long and twice the space.
- **Rebuild with these options...** applies either option to an existing database. Saved groups are never touched.

Project archives carry saved themes, saved labels and both build options.

# Speculate 0.10.0: projects that travel, a passage preview, themes on the map, and language tools in Compose

**Back up first: after 0.10.0 upgrades your data to schema version 9, 0.9.x can no longer open it.** Use **Back up to .zip**
in Settings before you install.

**Projects that travel**
- **Export project...** (in a project's menu, its inspector or the command palette) saves the whole project as one
  `.speculate` file: books, texts with every version and effect, databases with their maps and regions, groups, zines,
  tags, details and collections. A one-line reminder asks you to respect copyright, and you can leave the book files out;
  the dialog says plainly that passage text still travels inside the databases.
- **Import project...** on the Projects screen shows what will be added, what you already have and what will be renamed
  "(2)" before anything is written. Books you already have are reused, tags merge by name, and nothing in your library is
  overwritten. Importing the same file twice adds nothing.
- A damaged file, or one saved by a newer Speculate, is refused in plain words, and a failed import changes nothing. If
  the embedding model a database needs is missing, Speculate says so.
- The format is open and documented (`docs/project-archive-format.md`).

**See passages before embedding**
- **Preview the passages...** (from Build database and from a source) shows a book as numbered cards in reading order,
  with word counts. Switch between a paragraph and 2, 3 or 5 sentences and the cards re-cut at once.
- Leave out what isn't the story: "the story starts here" and "ends here" markers, an outline of sections to tick off,
  and single passages. What Speculate's cleanup guessed was front matter now shows as unticked sections with a reason
  ("Looks like a copyright page"), and you can tick them back.
- What you leave out is saved with the book, so every database built from it uses it, and it still holds when you change
  the passage size. Changing it for an existing database re-embeds only the passages that changed.
- **Word (.docx)** files can be sources and texts (texts keep their lines and stanzas exactly), and Markdown works for
  sources too. **MOBI** files are refused with a suggestion to convert them to EPUB, for example with Calibre.

**Themes on the map**
- **Group by theme** sets each book's own flavour aside, so passages gather by what they are about rather than by which book
  they come from. It is off by default, searches still rank by the real meaning, and each arrangement has its own regions.
- **Palettes** for the whole map: four colour sets for Colour by (one checked for colour-blind readers), four backgrounds
  and an outline colour, all shown live.
- **The axis strip.** While an A↔B axis query is active, a new Axis view shows it as a line from one pole to the other,
  every passage a dot at its score.

**Language tools in Compose** (in the right-click panel, out of the way until you open them; click-to-swap is unchanged)
- A language line ("verb · past tense · lemma *see*"); click the lemma to light every form of it in the passages.
- The word's role in plain words ("the subject of *drifted*").
- **Other forms**: every form of the word (*see, sees, saw, seen, seeing*). Forms that are not in your sources are lighter
  and say so; forms made by rule for unusual words are marked "may be wrong".
- **Keep the form** (a switch, off by default): swaps keep the slot's tense and number.
- Hovering a word also lights its other forms in the passages.
- Drag over a stretch of the poem to see its part-of-speech pattern and the closest match in each passage. It changes no
  text.
- **All candidates...** opens a ranked, searchable list; choosing from it is the same as clicking.

Word forms come from LemmInflect, whose dictionary is derived from the SPECIALIST Lexicon of the U.S. National Library of
Medicine (see the app's credits).

# Speculate 0.9.1: fixes from the sample run, imports that clean up after themselves, and Escape that works

No database change: 0.9.1 opens 0.9.0 data as it is, and 0.9.0 can still open it afterwards.

**Fixed (things that broke)**
- **Bulk actions on many items.** Moving 84 sources to Trash or adding 84 items to a project failed partway. Trash, Restore
  and Add to project are now one request each, and the message says how many worked and offers Retry for only the ones
  that did not.
- **Embedding a book with a very long passage.** A passage longer than the model can read (Little Brother's afterword)
  stopped the whole job. Long paragraphs are now split at sentence ends, and a failed job names the book and the reason.
- **Importing a book with one enormous paragraph** (The Blazing World) is no longer refused.
- **Context frames on booklet zines** could crash the studio. The page now measures them correctly, and if anything else
  ever crashes, the app shows a Reload button instead of a blank window.
- **Reader PDF of a booklet zine** is one page per zine page again.
- **Searches right after start-up** wait for the engine instead of failing.

**Importing and texts**
- Every format goes through one cleanup step: title, copyright and publisher pages, Project Gutenberg licence text, author
  pages and passages under 8 words are left out, and what was left out is recorded.
- Importing a folder shows what is in it first, prefers EPUB or TXT when a book is there in both, and can take the author
  from the subfolder name.
- **Import details...** fills in details for many sources at once from a CSV file, with a preview before anything is written.
- New texts can come from Markdown files (title, poet and lines kept exactly), and texts have the same Metadata panel as
  sources.
- The embedding estimate follows the text actually read, not the file size.

**Observe**
- The switch says **Similar together** and **Broad spread** again, with UMAP and PCA named quietly.
- Observe remembers where you were for each database: view, query, filters, selection and camera.
- Enter in **Must contain** searches what is in the box now.
- Decades written as "1950s" sort in time order; Colour by offers "each year" for short spans.
- The database chooser shows databases that are embedding, failed, empty or out of date, and does not open the broken ones.
- Region names leave out character names, and a region that is mostly one book says so.
- The Appearance panel says what each setting colours and when it shows.

**Zines**
- Riso inks are tried as a draft and converted once, when you press Apply inks or export; effect colours go only to their
  own plate.
- Poem frames are headed with the poem title and show the poet by default. A **Fit text** action, a search in the
  composition picker, and a clearer format switch in Export.

**Compose**
- Swaps fix "a" and "an" in the same change, and plural words are swapped for plural words.
- A variant's change count counts changed words, not clicks.

**Everywhere**
- **Escape** closes dialogs and sheets. If you have typed something, it asks "Discard changes?" first; while something is
  saving it does nothing. A click outside still never closes them.
- Each space comes back to where you left it, and lists keep their search, sort and filters for the session. A zine
  reopens on the page you left.
- The theme button switches Light, Night and System in one click. What's new is gone from the welcome screen.
- An empty active project no longer hides the whole library. "Ollama isn't running" appears once, with Check again.
- Sliders, focus rings, pickers with long titles and the Add tag popover no longer clip or scroll sideways.

# Speculate 0.9.0: Observe arranges passages by similarity, names regions and filters by source

**Back up first: after 0.9.0 upgrades your data to schema version 8, 0.8.x can no longer open it.** Use **Back up to .zip**
in Settings before you install. Speculate 0.9.0 upgrades the data the first time it opens it.

- **Similar together.** The 3D map in Observe now places each passage near the passages most like it, so passages about the
  same thing gather into islands. A new switch above the map, **Similar together / Broad spread**, chooses between this and
  the older arrangement along the main directions of difference. The choice is remembered for each database. "Similar
  together" is the default.
- **Arranged in the background.** Speculate arranges a database as soon as it has been embedded. While that runs, the map
  stays on the broad spread and a quiet note under the switch counts up ("Arranging passages... 40 %"); when it finishes,
  the dots move to their new places by themselves and your selection and results stay as they were. Databases embedded by
  an older version are arranged the first time you open their map. A database with fewer than 50 passages is too small and
  stays on the broad spread. If the arrangement fails, the note says so and offers Try again. The first arrangement after
  the engine starts takes a few seconds longer while a one-time compile runs; about 4 s for 2,800 passages and about 7 s for
  20,000 afterwards.
- **The corner marker and the axis arrow belong to Broad spread.** The 1, 2, 3 marker names the main directions of the
  broad spread, so it is hidden in Similar together. An axis query's arrow joins two averages of where passages sit, which
  mean nothing between islands, so it is not drawn there; a small note says so, and the passage colours and the legend
  still show the axis.
- **The Overview.** A new view next to 3D and 2D: a flat map of every passage, arranged by similarity, with the crowded
  areas outlined and named as **regions** by the words that set them apart ("machines · bodies · repair"). Zoomed out you
  see a few large regions; zoom in and each splits into the smaller ones inside it. Click a region's name, or the empty
  space inside its outline, to select its passages: they become the current results, most central first, and **Save
  group...** and **Open in Compose** work as for any results. A group holds at most 100 passages, so a bigger region is
  saved as its 100 most central. Regions are found in the background right after the arrangement, from the same layout, so
  outlines and regions always agree; a database with fewer than 50 passages has none. About a second at 20,000 passages.
  Filters and Colour work here too: passages outside the filters are drawn faint.
- **Region names on the 3D map.** A new **Regions** button in the 3D toolbar puts each region's name at its centre
  (large regions zoomed out, smaller ones zoomed in).
- **Filters.** A collapsible panel of small bar charts, one for each source field: author, tag and every metadata field
  (a year becomes decades). A faint bar is every passage with the value and the solid bar what also passes the other
  fields' filters. Values in one field combine with "or", fields with "and"; clear one field or all. The filters
  restrict the search itself (the engine takes `only_sources`, applied before the best N, Per source and Spread out, and
  also when a region is selected), show as chips under the query bar, dim the other sources in the 3D map, the Overview
  and the position chart, and come back with Back, Forward and History. A selected passage or region shows its share in
  each bar.
- **Must contain.** Keep only passages that contain a word or a phrase (case, punctuation and curly apostrophes do not
  matter), then rank them by meaning. It works in every search type, in Compare cards and when saving a group, shows as a
  chip, is saved in History, and the word is underlined in the result cards. A scan of 20,000 passages takes about 20 ms.
- **Colour by rank, source, region or field.** One **Colour by** menu colours the 3D map, the Overview and the position
  chart. **Colour: map region** tints the dots by region (with a legend of the largest regions); a field uses any
  source field, its legend lists the values with counts and a click on one filters by it. More than twelve values show
  the eleven commonest and Other. Remembered for each database.
- **Edit metadata for many sources.** On the Sources screen, select several sources and choose Edit metadata: set or
  remove a field on all of them, with suggestions of the keys and values already in use and a warning about respellings.
- **Facets read live metadata.** The charts use the sources' current details, not the copy frozen into each passage when it
  was embedded; result cards still show the frozen title. Sources in the trash are left out of the charts.
- **History.** Saved queries now keep their filters and required word. History saved by 0.8.x loads unchanged.
- **Under the hood.** The layout is a new background job kind (schema version 8). It is computed with UMAP (cosine, 15
  neighbours, a fixed seed, so the same passages always give the same map) and stored with its neighbour graph in the
  data folder's `projections` folder, together with the 2D layout the Overview draws. Its `regions` stage writes
  `<key>.regions.json` beside the layout, tied to its manifest; `GET /v2/databases/{id}/regions` serves it, and a new
  `region` query kind lets a region be saved as a group. Words come from a shared tokenizer (`vocab.py`, stop words and
  plural folding, no model load): spaCy tagging was measured at about 62 s for 20,000 passages against about 0.8 s.
  Outlines come from our own marching-squares code, not scikit-image. New `GET /v2/databases/{id}/facets`;
  `only_sources` and `must_contain` on the query, Compare and group endpoints (see the domain spec). The installer grows by
  about 68 MB for the packages the layout needs (umap-learn, numba, scipy, scikit-learn). On the largest database tested
  (2,802 passages) neighbours stay together noticeably better than in the broad spread (trustworthiness at 15 neighbours
  0.86 against 0.78).
- **Distinctive words.** When a region, the filters or a saved group is selected, the passages panel lists the words that
  selection uses more than the rest of the database. Click a word to keep only the passages that carry it (Must contain
  inside the same selection); **Save as group** saves those passages. It is different from the **Distinctive passages**
  search, which finds passages. The words are ranked by weighted log-odds, so a word seen once does not beat one used
  often; building the word counts takes about 0.4 s for 20,000 passages (once per database), then a selection is scored
  in milliseconds.
- **Theme trace.** In the 2D chart, a **Theme** picker takes one region and draws a thin band under each lane showing
  where that region's passages sit from the start to the end of the source. Chapter marks stay.
- **What is missing under a filter.** With a source filter on, a region with nothing left is greyed in the Overview and
  says "not present"; a region far below its usual share says "less than usual" (only judged when about ten passages were
  expected). The passages panel lists them, each with **Read without the filter**.
- **Bridges.** A new search under More: passages that sit between two regions of the map, because their nearest neighbours
  split between both. Ranked by the smaller of the two biggest neighbour shares (at least 30 % for the second), optionally
  between two regions you pick, and it respects the filters and Must contain.
- **A region's example is its central passage.** The example in a region's hover card is now the member that the most
  other passages point to as a neighbour (PageRank on the saved neighbour graph, 80 ms at 20,000 passages), not the one
  nearest the middle of the outline. Databases arranged by 0.9.0 test builds recompute their regions once.
- **Under the hood.** New `POST /v2/databases/{id}/keywords` and a `bridge` query kind (see the domain spec); `v2/graph.py`
  holds PageRank and the bridge scores, `v2/keywords.py` the keyness. The layout job also saves `.pagerank.npy` beside the
  layout. No new packages and no schema change.
- **A taller map.** The map in Observe now gets most of the window. At the default window size it is about twice as tall as in
  0.8.x (about 430 px instead of 210 px):
  - the page title and its subtitle share one line;
  - the search-type hint moved into the field's tooltip and the **?** guide;
  - Must contain shares a row with History;
  - the result actions are icons with tooltips;
  - the 3D map's zoom and view controls float over its bottom-left corner.

  In a narrow window the search modes fold into one **Query mode** menu. The Filters panel opens over the top of the map
  instead of pushing it down.
- **Match Compose is the one way to sync a frame.** The Inspector no longer has its own **Update to latest** button; it
  says which version a frame shows and points to **Match Compose**.
- **Not changed.** Your saved data is unchanged by the layout, the regions and the filters, and the broad spread is
  exactly what 0.8.x showed.

# Speculate 0.8.1: zine frames match Compose

- **Effects keep Compose's proportions at every zine size.** A composition in a zine is drawn in much smaller letters than
  in Compose, but settings given in pixels (the Riso offset, borders, shadows, rounded corners, underline thickness,
  roughness, wobble and the size steps of formatted words) kept their pixel size. Next to small letters they looked up to
  five times too big: a Riso overprint turned into a visible "3D" shadow. Now they scale with the text, in the studio,
  the page thumbnails and print, for compositions, Context frames and paragraph groups. Compose itself looks the same.
- **Match Compose.** A small button in the toolbar of composition, Context and paragraph group frames. One press shows the
  frame exactly as it is in Compose now: the latest version, with Compose's effects and text settings (font, line spacing,
  tracking, alignment, colour). The frame keeps its own size and fit. It is one Undo step, and a composition's linked
  Context frames move to the latest version with it. A Context frame keeps its part switches and styles. When a frame
  already matches, the button is greyed out and says "Matches Compose". It replaces the old "A newer version exists" note.
- **New frames start matching Compose.** A composition added from the source picker, a layout (including Composition and
  context), or Add to zine starts at the latest version with no effects or text settings of its own. Choosing another
  composition for a frame also clears the old one's. Copy, paste and duplicate still copy the frame as it is. The Text
  section's reset in the Effects sheet no longer stores the standard black colour on the frame; it hands the text back to
  Compose.
- **Small differences from Compose fixed.** "Struck through" gets the same extra line height as in Compose. The "Notes"
  citation placement now lists the changed words under the composition. Composition and Context text no longer breaks
  words with hyphens, and uses ligatures and kerning as Compose does.
- **Not changed.** Frames that already carry their own effects keep them until you press Match Compose; there is no
  automatic update of old zines.

# Speculate 0.8.0: what changed since 0.7.1

- **Map appearance in Observe.** A new **Appearance** button above the map restyles the 3D map and the 2D chart together,
  and the choice is remembered. Pick a result gradient from eight presets made for both the light and the night theme, or
  set your own start and end colours. Choose the axis colours, a marker shape (circle, square, diamond, triangle,
  hexagon or ring), and the colours of the hover ring, the selection ring and the plain points: every colour picker
  shows pleasing presets first, then a custom colour. Numbers on markers stay black or white, whichever reads better,
  with any gradient. **Reset to defaults** undoes it all.
- **Effects set in Compose carry over to the zine studio.** A composition placed in a zine used to start with a standard
  pink underline whatever you had set in Compose. Now the frame's base look is the version of the variant it is pinned
  to: the preset and every parameter (word highlight, passages, text settings, experimental), the block font, line
  spacing, tracking and alignment, and the bold, italics and colours in the text. Your edits in the studio are kept on the
  frame on top, and "Update to latest" moves the base while the frame's own edits stay. The studio page, the page
  thumbnails and the PDF all draw it the same way as the Compose sheet. Zines made before this simply start matching
  Compose; frames that already carry their own effects keep them.
- **The studio's effects editor is Compose's.** The frame toolbar button is now **Effects: From Compose / Custom / the
  preset's name** with a highlighter icon (it was a sparkle star reading "Default", which looks like an AI action). It
  opens the same editor as Compose's Effects drawer, with the same presets and controls, for composition and paragraph
  group frames. **Use Compose's effects** puts a frame back on its base.
- **All tags show in the library.** Sources, Texts, Collections, Databases and Projects now show every tag of an item in the
  list and on the card, wrapping under the title. Before, only the first few showed (one in the Sources list, none on
  cards). A row with many tags grows to hold them.
- **Add tags in the tag manager.** A "New tag" row at the top takes a name and a colour; Enter or Add tag creates it. A name
  that exists in any capitals is refused with a message. (The engine already treated tag names case-insensitively.)
- **Save and Compose on Compare cards.** Each query card has Save as a group and Open in Compose icons, using the same
  flow as the Explore results bar. A saved-group card opens in Compose directly.
- **Show more only when it helps.** A passage that runs one line past the clamp is shown whole; the button appears only when
  two or more lines would be hidden. The Groups details panel uses the same rule instead of counting characters.
- **Theme and sound in the top bar.** Two small icons before the Menu button, at every window width: the theme menu
  (System, Light, Night) and a sound button that mutes or unmutes, with the two volume sliders on right-click or the small
  arrow. There is a "Mute or unmute sound" command in the palette.
- **Show or hide details is an eye.** The frame toolbar's details button (composition, paragraph group and Context
  frames) now uses the eye icon, with a tooltip, in place of the oval.
- **Sound and theme in the menu.** The Menu has **Mute sound** (**Unmute sound** while it is off) next to **Switch theme**.
- **A composition that shows its Context has the same part switches.** Its eye menu lists the replaced word, strike-through,
  arrow, new word, source, group labels and numbers, for the Context it draws, exactly as a Context frame's does; while it
  shows the composition it keeps its own title, author and source switches.
- **Compose: focus mode no longer breaks the text.** Going in or out of focus mode used to rebuild the page under a
  measurement that still pointed at the old one, so lines wrapped at the wrong width and words split mid-word. The
  page now stays put (selection and caret too) and is simply given the whole window.
- **Compose: right-click opens the source passage too.** In Swap words, Edit text and focus mode a right-click opens
  the word panel; on a changed word it also opens the source passage card with its surrounding passages, in the
  Passages pane or, in focus mode, inside the word panel. Nothing floats on hover or left click. While editing, a
  right-click on selected text keeps the browser menu for cut, copy and paste.
- **Compose: Redo.** Ctrl+Shift+Z and Ctrl+Y put back what Ctrl+Z took away (typing, swaps, formatting, page breaks,
  part-of-speech overrides); there is a Redo button next to Undo and a Redo entry in the command palette. A new change
  ends the redo. The engine logs each redo as its own change (schema version 7), so the history sheet shows it.
  **Back up first:** after 0.8.0 upgrades your data to schema version 7, Speculate 0.7.x can no longer open it.
  Ctrl+X, Ctrl+C, Ctrl+V and Ctrl+A were checked in the edit sheet.
- **Zine studio: interaction.**
  - **Export shows the sheet.** The Export window is large, with the options on the left and the imposed sheet as it will
    print on the right, cut, fold and registration marks included. The preview follows the format, the paper, the sheet
    and the "Cut, fold and registration marks" switch, so you can see the marks before you click Export.
  - **The standard keys work.** Ctrl+Z, Ctrl+Shift+Z (or Ctrl+Y), Ctrl+X, Ctrl+C, Ctrl+V, Ctrl+D, Delete and Ctrl+A act on
    the frames wherever you last clicked, the side panel and the toolbar included. Before, they went dead whenever the
    Layers tab was open or a panel button had the focus. In a text or number box they act on the box, and after Escape
    (or Enter in a number box) on the page again. Cut is new. Pasting text from another app makes a text frame, pasting a
    picture makes a picture frame, and a copy also puts its text on the system clipboard. The Edit entries in the app menu
    follow the same rule.
  - **Alt+drag copies at once.** The copy stays where the frame was from the first movement, you carry the new one, and it
    is selected when you let go, as one undo. Press or release Alt during the drag to switch between moving and copying;
    the cursor shows a copy. Pressing Alt alone no longer wakes the Windows menu bar.
  - **Dragging across a spread.** A frame dragged towards the other page is drawn whole over both pages, the page it would
    land on is outlined, and it belongs to the page its middle is over when you let go, with groups moving together and one
    undo. The facing page's frames and the spine are snap targets.
  - **The font size control lines up.** Minus, the number and plus are one height, the number is centred in its box, and
    the unit is in the label rather than beside the digits.
  - The studio's text toolbar no longer squeezes its buttons on top of each other in a narrow window: it scrolls instead.
- **Context is its own layout, and clearer.** The page layout **Composition and context** puts a composition and its linked
  Context side by side; **Paragraph group** is a separate layout again (existing pages keep their paragraph groups, and
  old Context frames still load and draw). A Context can also stand on the facing page of a spread, level with its
  composition. The composition button shows the chosen composition's title and the link menu names compositions by title
  and page, not "Composition 1".
- **A Context shows the replaced words, in the composition's own effect.** By default each row is only the replaced word,
  wearing the same effect as its new word in the composition, so the first word of the Context visibly maps to the first
  word of the composition. Number, replaced word, strike-through, arrow, new word, source and group label are each a
  switch (the eye button); the number comes on by itself when the composition shows citation numbers. Group the words by
  **Word**, **Sentence** or **Paragraph**; rows sit level with their words on the same page or across a spread. Each part
  has its own colour, background, size and weight, and the number badge a full box (border width and style, radius,
  padding, shadow), which also fixes the number touching its circle. **Effects** on a Context frame is Compose's effects
  editor, as an override over the composition's. A new Context starts in the composition's font, size, leading, tracking,
  colour and effects.


# Speculate 0.7.1: what changed since 0.7

- **Context frames follow the composition's Word style in every view.** Before, only the Source passages view did: in
  Replaced words and Sentence by sentence the new word was plain bold. Now each replacement word wears the same mark as
  in the composition (underline, block, pill, riso, ink bleed and the rest), so you can match a word in the Context to the
  same-looking word in the composition. A frame's own Word style still wins. The row already shows the number and the
  original word, so the citation styles add no second number and the struck-through style no second copy of the
  original; the marginal tick is left out for the same reason. Changing the style re-fits the frame and keeps aligned
  rows level with their sentences. It works on screen and in print, and ink bleed brings its own filters.
- **A blank line between stanzas is one clean break.** With paragraph spacing above 0, a blank line used to add the
  spacing twice on top of its own line. A blank line (empty, or only spaces) is now exactly one line high with no spacing
  of its own, so the break is the previous line's spacing plus one line, in zine frames, in print and on the Compose
  sheet. Several blank lines add one line each. With paragraph spacing 0 nothing changes.

# Speculate 0.7: what changed since 0.6

- **Observe.**
  - The 3D map has a free camera: turn in any direction with no limit, pan without a limit, zoom toward the pointer from
    far out to very close, and fly with W, A, S, D, Q and E. Close up, the nearest neighbours of the selected passage get
    lines and labels. Result markers are one design in 3D and 2D: a blue ramp for rank, size and number, readable in
    both themes.
  - Like these, not those has labelled lists and a saved-group picker. "Contrast books" is now **Distinctive passages**
    and "Surprise" is **Outliers**. Names wrap in every list and picker.
  - **Back** and **Forward** (Alt+Left and Alt+Right) and a **History** list bring earlier queries back without typing
    them again. The history is kept between sessions.
  - Result cards and Compare rows show their actions as small icons that fade in, so a card never changes height.
    Show context shows the passage before, the marked passage, then the passage after. Save is at the top of the
    passages panel.
  - The database picker has the first line of the query bar to itself, so its full name always shows.
  - The 2D chart says "Position in the source", and Observe, the Wiki and the tooltips say "source" wherever a source is
    meant.
- **Compose.**
  - **Effects** has full controls in collapsible sections, each with a reset: word highlight, text (weight, word and line
    spacing, paragraph spacing, first-line indent), experimental effects and "Keep text tidy". Presets have descriptive
    names: Quiet underline, Pink overprint, Struck through, Yellow bleed. Old compositions look the same.
  - Citation numbers on one line fold into one label ("1-3"), so they never overlap, also when you zoom.
  - A left click on a word changes it **at once**; a double click changes it twice and selects nothing. Dragging across
    words to select them for formatting now works every time.
  - Right-click a word for one panel with the candidates, revert, show source, Treat as and "Start a new page here". It
    stays out of the way of the Effects drawer.
  - The sheet **zooms** from 25% to 800% and has **paper sizes** (A3 to Tabloid, portrait or landscape) saved with the
    composition. In Compose, Ctrl+1 is 100% zoom and Ctrl+0 fits the width, instead of Go to Sources and the interface
    size. They work with the Effects drawer open.
  - The current word has no box: it shows its effect straight away.
- **Zine studio.**
  - One toolbar design for every bar (32 px controls, 18 px icons), and **Colour**, **Alignment** and **Properties**
    panels that stay on the screen. The Layers panel follows the same look.
  - Any font size from 1 to 999 pt, decimals included, for text, composition and Context frames and for single words.
  - **Show** switches (Title, Author, Source and more) and **Word style** presets. "Newer version" is a quiet marker in
    the toolbar instead of a label on the page.
  - **Context frames** tell what happened in a composition: replaced words, sentence by sentence, or the source
    passages. They share the composition's word style and its citation numbers, can sit anywhere on the zine, and a
    composition can switch to showing its context. The old Context frame is now called **Paragraph group**.
  - Pages turn with a hinged leaf that shows the real pages (700 ms, none with Reduce motion), with arrows beside the
    spread. Text is sharp at every zoom. A drawn text box stays selected; double-click or Enter edits it.
  - Paragraph spacing and first-line indent now apply to composition frames and in print.
  - A 16-page zine no longer makes the window scroll sideways at the minimum width. At 25% zoom the toolbar sits clear
    of the page. The composition toolbar, with its context controls, fits at 960 px.
- Fixed along the way: with the Effects drawer open, Ctrl+1 used to leave Compose for Sources; it now zooms the sheet.
  Zine page thumbnails no longer widen the whole window.

# Speculate 0.6: what changed since 0.5

- **New search types in Observe.** Besides Text, Arithmetic and Axis:
  - **Both** (`sea & grief`): passages that match every term (2 to 4); each card shows the score for each term.
  - **Like these, not those** (under More): add passages with "Like" / "Not like" on any result card, or load a saved
    group, then Run. The passages you picked never appear in the results.
  - **Contrast books** (under More): what sets the chosen books apart from the rest of the database or from other books.
  - **Surprise** (under More): the odd ones out, against their nearby passages or against their whole book, optionally
    about a word.
- **Spread out.** A switch beside Per source that pushes near-duplicates down so the results cover more ground. It works
  for every search type, in Compare, and when saving a group.
- **Axis queries read plainly.** The optional third box is "about… (optional)": it limits the ranking to passages about
  that word (`calm <-> violent about "sea"`; `near` still works). Results are ranked toward the second idea, and values
  read "95% toward violent" instead of signed numbers.
- **3D map.** The corner marker labels the map's three main directions 1, 2 and 3, with a tooltip explaining them, and the
  map opens at an angle so all three are visible.
- The Wiki explains every search type.

# Speculate 0.5: what changed since 0.4

- **Window and sidebar.** The File / Edit / View / Window bar is gone. Its commands are in a Menu button beside the window
  controls. The title bar always shows "Search or run a command (Ctrl K)" and "Library search (Ctrl Shift F)". The
  collapsed sidebar is a single column of icons with tooltips. The project quick-switcher is gone: set or clear the
  active project on the Projects page. Panels scroll in one place only.
- **Wiki.** A new Wiki space in the sidebar (F1), with a searchable user guide that works offline.
- **Selection and dismissal.** Click empty space to deselect, in lists and in the zine studio. Dialogs, sheets and side
  panels stay open until you close them; Escape and outside clicks only close menus, pop-ups and the command palette.
- **Observe.** The 2D chart shows where the ranked passages fall in each book (left to right) and their score (up), with
  chapter marks. For an axis query the 3D map draws the axis between its two poles. In Compare, Show more appears only
  when a passage is cut off. Saving a group opens a single, fixed panel.
- **Compose.** Each word state has one clear look: an effect, a quiet hover underline, or one box for the active word. Hovering or clicking a word no longer shows a floating "Was" card over the text; what a swapped word was and where it came from is in the right-click panel.
  Effects have more room. Compositions have more space between words. Double and triple clicks no longer select whole
  sentences. Opening the Effects drawer no longer covers the toolbar.
- **Sources.** Embed has its own place at the end of each row instead of appearing over the author.
- **Zines.** Font sizes are in points and show the real size straight away; a size you type is kept even if you click
  elsewhere before Enter. Font changes apply to the whole selected text frame. Facing pages meet at the spine and turn
  with a page-flip animation (off with Reduce motion). One click selects any frame on any page.

# Speculate 0.4: release notes

The first release of the Electron app. It replaces the Godot client; the engine and your data model carry over.
The in-app Wiki has the screen-by-screen tour.

## Read this first

- **Open your data with the new app only.** The first time the new engine opens `%LOCALAPPDATA%\Speculate\data-v2`
  it upgrades the database (schema version 6) and converts every zine to the freeform model. The old Godot build can no
  longer preview or export those zines. Make a backup first if you want a way back: Settings, Data, Back up to .zip.
- The build is **unsigned**; Windows may warn about an unknown publisher.
- Old Wisp data (`%LOCALAPPDATA%\Wisp`) is not read or changed.

## What is new

**A new interface.** Light and Night themes, a sidebar with Projects, Library / Write / Explore / Publish groups (every
space has its own place: Projects, Sources, Collections, Databases, Texts, Compose, Observe, Groups, Zines), a command
palette (Ctrl+K), library search (Ctrl+Shift+F), keyboard shortcuts for navigation and common actions (Ctrl+1 to 9), a
jobs panel, focus mode and an engine status banner. Interface size and Reduce motion settings; sound is off by default.
At large interface sizes the sidebar opens over the content. Errors say what went wrong and offer Retry; actions show
when they are busy and cannot run twice; Undo notices stay until they time out.

**Projects and Groups.** Projects gather sources, texts, groups and zines for one line of work; the switcher limits the
library to the active project. Groups lists every saved paragraph group with its query, passages and the variants that
use it, and opens it in Observe or Compose.

**Library.** Sources, Collections, Databases, Texts and Projects share one list design with filters, sorting, a
details inspector and context menus. Import by dialog or by dropping files onto the window. A single **tag registry**
(rename, recolour, merge, delete with an undoable trash). **Trash** with restore, delete forever and Empty trash.

**Observe.** The same queries (text, arithmetic, axis; type `calm <-> violent` for an axis), with a 3D map of every
passage that turns as a whole, a 2D chart ("Where your matches fall in each source") with labelled axes and numbered
pins, saved groups with short names, and **Compare**: a board of up to nine cards you drag, resize and collapse, with
overlap highlighting when you want it.

**Compose.** A start page with your open tabs and recent compositions. A rich-text editor on a page-like sheet; typing is
never lost to a save in flight, a page change or leaving the screen. A labelled toolbar, a format bar (bold, italic,
underline, colour, highlight, size, alignment, spacing), an Effects drawer, a resizable split you can swap (passages sit
beside the text even in small windows), part-of-speech overrides ("Treat as..."), revert-all with a confirmation and an
exact Undo, and a history sheet. Formatting is stored in the engine and survives swaps.

**Zines.** A freeform canvas: text, composition, context, image and shape frames you can move, resize, rotate, group,
lock and layer, with snapping, guides, page layouts and auto-fit text. Selecting a text frame shows all its text options;
an empty picture frame says "Choose picture…" and takes dropped images (PNG, JPEG, WebP, GIF). Copy and paste frames
between pages and zines, zoom with Ctrl+plus/minus, and resize or rotate several frames together. If the zine changed
elsewhere, the studio offers "Reload latest" or "Keep mine". Image filters (mono, riso, duotone). **Riso mode**:
up to three inks with tints, overprint preview, per-ink separation plates. Print preview, reader PDF and imposed 8-page
and 16-page sheets with cut and fold marks, made by Chromium and imposed by the engine. A poem placed on a page stays
the version you placed; when it changes, the studio says "Newer version" and offers "Update to latest". Every menu opens
from the keyboard with Shift+F10 or the Menu key. Template (version 1) zines and the engine's old page renderer are
retired; older zines were converted to freeform pages on upgrade.

**Data safety (new in this release).** Settings, Data shows the data folder, backs the whole library up to one .zip and
restores one. A restore validates the archive before touching anything, refuses backups from a newer Speculate, asks for
confirmation, then swaps the folders and keeps your previous folder beside it (`data-v2.before-restore-<timestamp>`).
Settings, About lists every bundled component and its licence from the build's generated notices.

**Packaging.** `Speculate.exe` with the frozen engine beside it, a zip and an NSIS installer made by electron-builder, a
copyleft audit of the frozen engine, per-file hashes verified at every launch, and two smoke tests (engine, delivered app).

## Changes under the hood

- Engine: `GET /v2/data`, `POST /v2/data/backup`, `POST /v2/data/restore`, `GET /v2/notices` (contract in `domain-spec.md`,
  "S9b additions"); OpenAPI covers every `/v2` route. Tags, search, recents, permanent delete, the format layer, zine model
  v2, imposition from Chromium PDFs and riso mode arrived with S2.
- The Godot frontend, its export steps, the Inno Setup installer scripts and the Godot-era CI job are removed from the
  build, test and packaging paths. Inter for engine-drawn PDFs now lives in `engine/wisp_slice/resources/fonts/inter`.
- Verification is one command, `scripts/verify_desktop.ps1`; CI runs it (`candidate-validate.yml`).

## Known limitations

The ones that matter most on day one:

- Unsigned; installer lifecycle untested on a clean machine; no auto-update.
- Ollama is required to embed new databases; very large databases are slower than the 20k-chunk case that was measured.
- Not built: links in rich text, MOBI, OCR, right-to-left layout, sync or sharing, macOS and Linux builds.

## Upgrading from the Godot build

1. Close the Godot app. 2. If you want a rollback, copy `%LOCALAPPDATA%\Speculate\data-v2` somewhere safe (or use the new
app's backup before changing anything else). 3. Start `Speculate.exe`; your texts, databases, groups and zines are there.
4. Delete the Godot build. Interface preferences (scale, volume, reduced motion) start from defaults.
