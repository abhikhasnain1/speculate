# Licensing and asset review

Asset-specific facts and review decisions belong in the repository-root `ASSET_LICENSES.yml`; human-readable
attribution belongs in `THIRD_PARTY_NOTICES.md`. This directory stores complete licence texts for third-party
material when a licence permits redistribution and the text is available. Font licence texts that ship with the app
live beside the fonts (`desktop/assets/fonts/OFL-*.txt`, `engine/wisp_slice/resources/fonts/`).

## Project source-code licence

Speculate's source code is licensed under the GNU General Public License, version 3 or (at your option) any later
version (`GPL-3.0-or-later`; full text in the repository-root `LICENSE`). The project's own non-code material (status
`original` in `ASSET_LICENSES.yml`: icons, the application icon, sounds, documentation, wiki text, screenshots and
pictures made for the project) is licensed under CC BY 4.0 (`CC-BY-4.0.txt` here). `NOTICE` at the root states both.
Third-party material keeps its own licence.

## Review statuses

The asset manifest uses these statuses:

- `verified`: provenance and redistribution terms have been checked and the required notice or licence text is
  recorded.
- `review-required`: evidence is incomplete; keep out of public packages until the review is resolved.
- `replace`: a cleared replacement is required before public distribution.
- `remove`: the material must not enter repository history or release output.
- `generated`: produced by a tool; confirm the tool's terms.
- `original`: created for this project by a contributor who has confirmed ownership and the project's right to use it.

## Adding an asset

Before committing a new font, image, sound, template, sample text or fixture:

1. Add a manifest entry with `path`, `status`, `source`, `author`, `license` and `usage` (`scripts/ci/Test-Repository.ps1`
   fails when a tracked asset has no matching entry).
2. Record the exact source URL, download date, creator, licence version, modification history and, when practical, a
   SHA-256 digest.
3. Save the complete licence text beside the asset or here when redistribution is permitted, and add required credit to
   `THIRD_PARTY_NOTICES.md`.
4. Confirm that commercial use, modification, embedding and redistribution in a packaged desktop application are
   allowed.
5. Prefer original, clearly licensed, public-domain or synthetic content for tests and examples. Do not use excerpts
   from modern books or poems as convenient test data.

A new npm or Python dependency needs a licence on the allowlist (`npm run licenses` in `desktop/`; the copyleft audit in
`packaging/windows/build_candidate.py`). Anything else needs an explicit, recorded decision from the owner.

## Public-release gate

A public source repository or application package should contain no asset with status `review-required`, `replace`
or `remove` unless the owner records an explicit, evidence-backed exception.
