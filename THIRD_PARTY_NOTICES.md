# Third-party notices

This file records attribution for third-party material that is stored in this repository. It is not a substitute for
the complete licence texts. `ASSET_LICENSES.yml` is the authoritative inventory of every bundled asset (source,
author, licence, intended use). The packaged app also carries generated notices for every npm and Python package it
ships and for Electron and Chromium (`resources/notices.json`, shown in Settings, About, and the `licenses` folder
beside `Speculate.exe`).

## Interface fonts

- **Files:** `desktop/assets/fonts/*.woff2`
- **Families:** Inter (The Inter Project Authors), Newsreader (The Newsreader Project Authors, Production Type),
  Fraunces (The Fraunces Project Authors, Undercase Type) and JetBrains Mono (The JetBrains Mono Project Authors)
- **Source:** https://github.com/google/fonts (the `ofl` directories)
- **Licence:** SIL Open Font License 1.1
- **Licence texts:** `desktop/assets/fonts/OFL-Inter.txt`, `OFL-Newsreader.txt`, `OFL-Fraunces.txt`,
  `OFL-JetBrainsMono.txt`

The woff2 files are container conversions of the published variable fonts; glyph data and axes are unchanged. The
fonts must not be sold by themselves.

## Inter variable fonts for print

- **Files:** `engine/wisp_slice/resources/fonts/inter/`
- **Copyright:** The Inter Project Authors
- **Licence:** SIL Open Font License 1.1 (`OFL-Inter.txt` beside the fonts)

The engine instances these TTFs in memory to draw zine and riso PDFs. They are unchanged copies of the published fonts.

## DejaVu Sans Mono print font

- **File:** `engine/wisp_slice/resources/fonts/DejaVuSansMono.ttf`
- **Source:** Unmodified DejaVu Sans Mono distributed with Matplotlib, with its accompanying licence.
- **Copyright:** Bitstream; DejaVu changes are public domain; Arev contributions by Tavmjong Bah.
- **Licence:** Bitstream Vera / DejaVu font licence, including the Arev notice.
- **Full notice:** `engine/wisp_slice/resources/fonts/LICENSE_DEJAVU`

This font is used by the older print exports and as the fallback for zine PDFs. It was copied unchanged; PDF subsetting is performed
by ReportLab.

## LemmInflect and the SPECIALIST Lexicon

The engine uses LemmInflect (MIT, Brad Jascob) to produce the inflected forms Compose offers. Its data derives from the
SPECIALIST Lexicon of the Lexical Systems Group, U.S. National Library of Medicine. The attribution and the terms
pointer are in `packaging/windows/notices/LEMMINFLECT_SPECIALIST.txt` and ship with the package.

## Project-authored material

The interface icons (`desktop/assets/icons`), the two interface sounds (`desktop/assets/sounds`, deterministic
synthesis with no samples), the application icon (`desktop/build/icon.png`) and the screenshots under `docs/design` and
in the in-app Wiki are written for this project. No third-party icon set or recorded audio is included.
