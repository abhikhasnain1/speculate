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

## The 1.0.0 sample (2026-11-23, with five zines)

- **Not in git** (115 MB; `.gitignore` keeps it out). Before a release build, copy it into this folder of the checkout the
  build runs from.
- **The file:** 120,200,412 bytes, sha256 `fb9eb0b2db1f4a83b76e2c7fe6a146c6bc962c9b3af4ccf51571600f0a08053a`, saved by
  Speculate 1.0.0 with the prepared theme words.
- **How it was made:** entirely through the app's interface.
- **Contents:** 21 books and 36 poems, 2 databases (Standard options), 4 groups, the theme "Machines and apparatus", 9
  reworked poems, and five zines: "The Machine Tyger", "Signals from Mars" (two-ink riso), "Herland Field Notes" (16
  pages), "The Last Person Alive" (120 x 150 mm, night palette) and "Machines and Apparatus" (three-ink riso). The zines
  carry 15 public-domain or CC0 pictures, each credited with its source and licence on its zine's colophon.
