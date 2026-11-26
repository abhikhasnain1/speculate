# The bundled sample project

Welcome's **Open the sample** card imports `whats-in-a-sci-fi-poem.speculate` from this folder (a `.speculate` project
archive, see `docs/project-archive-format.md`).

- **Drop-in:** put the finished archive here as `whats-in-a-sci-fi-poem.speculate`. Nothing else changes.
- **Packaging:** `electron-builder.yml` copies `sample/*.speculate` to `<install>/resources/sample/` (an
  `extraResources` entry), so the installer, the zip and `win-unpacked` all carry it. The packaged app finds it with
  `process.resourcesPath`; a source run finds it here (`app.getAppPath()/sample`). `SPECULATE_SAMPLE_DIR` overrides the folder.
- **Without the file** the Welcome card says the sample is not part of this build and its button is disabled.
- **Thumbnail:** the card's pictures are `src/features/welcome/sample-map.png` and `sample-map-night.png` (1280 x 480, light
  and night, bundled in the renderer; the card shows the one that matches the theme).
- The archive adds roughly its own size to the installer; it is imported into the user's library only on click.

## The 1.0.0 sample (2026-11-25, with ten zines)

- **Not in git** (120 MB; `.gitignore` keeps it out). Before a release build, copy it into this folder of the checkout the
  build runs from.
- **The file:** 125,317,970 bytes, sha256 `ce56a3d3f8501d68f397b84ce0af8f83861f92a67b65924ed6a06b4f501e5104`, saved by
  Speculate 1.0.0 with the prepared theme words.
- **How it was made:** entirely through the app's interface.
- **Contents:** 21 books and 36 poems, 2 databases (Standard options), 4 groups, the theme "Machines and apparatus", 9
  reworked poems, and ten zines: "The Machine Tyger", "Signals from Mars" (two-ink riso), "Herland Field Notes" (16
  pages), "The Last Person Alive" (120 x 150 mm, night palette), "Machines and Apparatus" (three-ink riso), and five in a
  black, violet and acid-green glitch style: "BROKEN MONUMENT", "GLITCH LONDON", "ELDORADO 404", "REALMS OF NOISE" and
  the 8-page mini booklet "OZYMANDIAS 404 MINI". The zines carry 18 public-domain or CC0 pictures, each credited in
  its zine.
