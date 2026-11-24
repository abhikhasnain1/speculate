# Licensing and Asset Review

This directory stores complete license texts for third-party material when a
license permits redistribution and the text is available. Asset-specific facts
and review decisions belong in the repository-root `ASSET_LICENSES.yml`; human-
readable attribution belongs in `THIRD_PARTY_NOTICES.md`.

## Project source-code license

Wisp does not yet have a repository-root source-code license. Until the owner
chooses and adds one, no public open-source grant should be inferred from the
presence of this repository or from third-party asset licenses.

## Review statuses

The asset manifest uses these statuses:

- `verified`: provenance and redistribution terms have been checked and the
  required notice or license text is recorded.
- `review-required`: evidence is incomplete; keep out of public packages until
  the review is resolved.
- `replace`: the prototype can continue to use the local file, but a cleared
  replacement is required before public distribution.
- `remove`: the material must not enter repository history or release output.
- `generated`: produced by a tool or engine; confirm the tool's terms and replace
  placeholder branding where appropriate.
- `original`: created for Wisp by a contributor who has confirmed ownership and
  the project's right to use it.

## Adding an asset

Before committing a new asset:

1. Add a manifest entry with `path`, `status`, `source`, `author`, `license`, and
   `usage`.
2. Record the exact source URL, download date, creator, license version,
   modification history, and a SHA-256 digest when practical.
3. Save the complete license text here when redistribution is permitted, and
   add required credit to `THIRD_PARTY_NOTICES.md`.
4. Confirm that commercial use, modification, embedding, and redistribution in
   a packaged desktop application are allowed.
5. Prefer original, clearly licensed, public-domain, or synthetic fixture
   content for tests and examples. Do not use excerpts from modern books or
   poems as convenient test data.

## Public-release gate

A public source repository or application package should contain no asset with
status `review-required`, `replace`, or `remove` unless the owner records an
explicit, evidence-backed exception. Files currently excluded by `.gitignore`
are intentionally preserved on the local machine for inspection or prototype
continuity; do not force-add them merely because they exist locally.

The authoritative local license evidence currently included with the prototype
is:

- `Assets/EXE - Mini Scifi UI Pack/EXE - Mini Scifi UI Pack/Fonts/Nunito/OFL.txt`
- `Assets/EXE - Mini Scifi UI Pack/EXE - Mini Scifi UI Pack/Fonts/Zen_Dots/OFL.txt`

Copy or normalize those texts into this directory only when the final repository
layout is decided; do not create a second, potentially divergent license copy
without a reason.
