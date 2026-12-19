<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/banner-dark.svg">
    <img alt="Speculate: a tool for computational co-creativity" src="docs/readme/banner-light.svg" width="100%">
  </picture>
</p>

<p align="center">
  <img alt="Version 1.1.0" src="https://img.shields.io/badge/version-1.1.0-111111?style=flat-square">
  <img alt="Windows x86-64" src="https://img.shields.io/badge/platform-Windows%20x86--64-5B5F6B?style=flat-square">
  <img alt="Local-first" src="https://img.shields.io/badge/local--first-7C3AED?style=flat-square">
  <img alt="Embeddings with Ollama" src="https://img.shields.io/badge/embeddings-Ollama-4D7C0F?style=flat-square">
</p>

<p align="center">
  <b>Steer procedural compositions with words from vector-embedded passages.</b><br>
  <b>Give your new textual artefacts a handheld home as printed zines.</b>
</p>

Speculate is a tool for computational co-creativity, for writing with other people's words. An embedding model reads your
books and maps every passage by meaning. You search that map, gather passages, then rework a poem by swapping its words
for words of the same grammatical kind drawn from them. You choose each one, and each one stays cited to its source.
Steer toward a theme, test whether the poem really moved, and print the result as a zine.

<p align="center">
  <img alt="A 3D map of 17,944 passages from 21 science fiction books turning slowly, its regions in violet, pink, orange, teal and blue" src="docs/readme/observe-3d-anim.webp" width="100%">
</p>

## Download

**[Download Speculate 1.1.0 for Windows](https://github.com/abhikhasnain1/speculate/releases/latest)**: the installer,
`Speculate-Setup-1.1.0.exe`, or the same app as a zip to unpack and run, `Speculate-1.1.0-win-x64.zip`. For 64-bit
Windows 10 or 11.

1. Run the installer. It installs for your account only, so it needs no administrator rights, and adds Speculate to
   the Start menu. Windows may say *Windows protected your PC* because the app is not signed yet: choose **More info**,
   then **Run anyway**.
2. Open Speculate and choose **Open the sample** to start with a ready-made project.
3. To embed your own books and run new searches, install [Ollama](https://ollama.com), then run
   `ollama pull nomic-embed-text` in a terminal once. Everything in the sample opens without it.

## Observe

Speculate splits each book into passages and embeds every passage with a local embedding model. Observe shows a
database as a map of those vectors and ranks passages by cosine similarity to a query. A query can be a phrase (*a
machine that thinks*), vector arithmetic (*sea + storm − calm*), an axis between two terms (*machine ↔ nature*), or a
contrast between two sets of examples. The best matches are numbered on the map and listed with their text. The map
can be coloured by region, decade, author or any other metadata field, and a set of passages can be saved as a group.

<table>
  <tr>
    <td width="50%"><img alt="The Theme words panel for the theme Machines and apparatus: words such as mechanics, electrical, electrician, wiring and Edison, each marked steady, beside the map" src="docs/readme/observe-theme-words.webp"></td>
    <td width="50%"><img alt="The Positions chart for 'a machine that thinks': one lane per book with its chapters, the fourteen best passages placed by position and score, and the passages listed beside it" src="docs/readme/observe-positions.webp"></td>
  </tr>
  <tr>
    <td><sub><b>Theme words.</b> Words close to the theme <i>machines and apparatus</i>, with a stability check for each.</sub></td>
    <td><sub><b>Positions.</b> Score against position in each book for <i>a machine that thinks</i>, with chapter marks.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img alt="The Compare board with six searches side by side: a machine that thinks, a city in ruins under a dead sun, the calm of a still night at sea, a monster made by science, a voyage beyond the atmosphere, a society with no poverty" src="docs/readme/observe-compare.webp"></td>
    <td width="50%"><img alt="An axis search from machine to nature: every passage placed along the axis as a dense bell, the words on the line above it, and the passages nearest the nature end listed beside it" src="docs/readme/observe-axis.webp"></td>
  </tr>
  <tr>
    <td><sub><b>Compare.</b> Six queries side by side on the same database.</sub></td>
    <td><sub><b>Axis.</b> Every passage projected onto the axis <i>machine ↔ nature</i>, with the words found along it.</sub></td>
  </tr>
</table>

### Clusters, regions and words

**Similar together** arranges the map so that each passage sits near its nearest neighbours. Because every book has its
own vocabulary of names, places and style, passages also gather by book and, in the sample, by decade. **Group by theme**
sets that per-book flavour aside and arranges the map again, so passages gather by subject across books. Only the
arrangement and the regions change; searches still rank on the original vectors.

<table>
  <tr>
    <td width="50%"><img alt="The 3D map with Similar together, coloured by decade on a dark background: the 1820s form teal islands at the top left, the 1870s orange ones at the top right, the 1890s green ones at the right and the 1910s blue islands at the bottom right" src="docs/readme/clusters-similar.webp"></td>
    <td width="50%"><img alt="The same 3D map with Group by theme on, coloured by decade on a light background: the decades are mixed through the map, which is labelled by regions such as father · love · life, know · man · asked and water · sea · sun" src="docs/readme/clusters-theme.webp"></td>
  </tr>
  <tr>
    <td><sub><b>Similar together.</b> Coloured by decade: the books of each period form their own islands.</sub></td>
    <td><sub><b>Group by theme.</b> The same passages, mixed across decades and gathered into regions by subject.</sub></td>
  </tr>
</table>

Regions are found where the map is dense and named after the words that set them apart. Clicking a region needs no
query: its most central passages become the results. For any selection (a region, a search, a saved group), the panel
lists its **Distinctive words**, the words the selection uses more than the rest of the database, with their counts.
Clicking a word keeps only the passages that contain it.

<table>
  <tr>
    <td width="50%"><img alt="The region warriors · great · planet selected on the map, its 100 most central passages marked, and its distinctive words: mars, martians, planet, trees, pit, professor, red, direction, great, side, green, huge, warriors, guns" src="docs/readme/region-words.webp"></td>
    <td width="50%"><img alt="The saved group Utopias: a society with no want on the 3D map, its 40 passages at the lower left, and its distinctive words: society, poverty, equality, charity, wealth, class, labor, education, nation, selfishness, social, enforce, cultured, system" src="docs/readme/selection-words.webp"></td>
  </tr>
  <tr>
    <td><sub><b>A region, no query.</b> <i>warriors · great · planet</i>: mars, martians, planet, pit, red, guns.</sub></td>
    <td><sub><b>A saved group.</b> <i>Utopias: a society with no want</i>: society, poverty, equality, charity, wealth, labor.</sub></td>
  </tr>
</table>

A search can also start from examples instead of words. **Like these, not those** takes passages marked **Like** and
**Not like** from earlier results and ranks the database toward the first set and away from the second.

<p align="center">
  <img alt="Like these, not those: three liked passages from The War of the Worlds and Edison's Conquest of Mars, two rejected ones from Mizora and Pygmalion's Spectacles, and the results gathered at the right edge of the map, led by Edison's Conquest of Mars at 0.7647" src="docs/readme/like-not-like.webp" width="100%">
  <br>
  <sub>Three passages about Martian war machines liked, two about reason and illusion rejected: the results are the war machines.</sub>
</p>

## Compose

Compose works on a variant of a poem bound to a group of passages. Clicking a word replaces it with a word of the same
part of speech, and by default the same inflection, taken from those passages; clicking again steps to the next candidate. Right-clicking a
word opens the word panel with the candidate list, the passage the current word came from, and its part of speech and
form. Candidates can be re-ranked toward a theme, and a drift meter compares how far the poem moved toward that theme
with the movement produced by the same number of random swaps. Every swap records its source passage.

<p align="center">
  <img alt="Blake's London in Compose in dark mode, its swapped words in orange-red blocks, with the word panel open on the swapped word bureaucracy: noun, singular, lemma bureaucracy, the object of 'of'; it replaced woe and came from Omega: The Last Days of the World, passage 5; other forms, Keep the form and All candidates" src="docs/readme/compose-word-panel.webp" width="100%">
  <br>
  <sub>The word panel on <i>bureaucracy</i> in Blake's <i>London</i>: its grammar, the word it replaced, the passage it came from and its other forms.</sub>
</p>

Changed words can be marked with an underline, a box, a rounded box, the original word struck through above them, ink
bleed, a margin tick or citation numbers, with optional misregistration, jitter, skew, wobble, grain and roughness. The
settings are stored with the variant and carry over into zines.

<table>
  <tr>
    <td width="50%"><img alt="London in Compose in light mode with the Effects panel open: the presets and the experimental sliders for misregistration, ink bleed, grain, roughness, wobble, rotation jitter and skew, with a multiply blend; the swapped words bleed in orange-red" src="docs/readme/compose-effects-panel-light.webp"></td>
    <td width="50%"><img alt="Ozymandias in Compose in dark mode with the Effects panel open: the presets and the word highlight styles from underline to struck ghost; the swapped words bleed in acid green" src="docs/readme/compose-effects-panel.webp"></td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img alt="London cycling through word effects in orange-red on white: underline, block, rounded block, superscript citation, struck ghost, ink bleed, marginal tick, then misregistration and a glitch" src="docs/readme/effects-anim-light.webp"></td>
    <td width="50%"><img alt="Ozymandias cycling through word effects in acid green on black: underline, block, rounded block, struck ghost, ink bleed, then growing misregistration and a glitch with jitter, skew, wobble and grain" src="docs/readme/effects-anim.webp"></td>
  </tr>
</table>

## Zines

The zine studio is a freeform page editor for 8-page and 16-page fold-and-cut booklets and single-page reader formats,
at standard or custom page sizes. A composition frame places a variant of a poem; a Context frame lists each replaced
word against its replacement, aligned line by line with the poem on the same or the facing page. Pages also take text,
pictures with mono, duotone and halftone filters, shapes and rules, which can be rotated, layered and grouped.

<p align="center">
  <img alt="Four zine covers made in Speculate: BROKEN MONUMENT in violet and acid green, GLITCH LONDON in violet with a black bar, ELDORADO 404 in black and signal orange on white, REALMS OF NOISE in cyan and black on a grey engraving" src="docs/readme/zine-covers.webp" width="100%">
</p>

<p align="center">
  <img alt="The Zine Studio in light mode on the ELDORADO 404 spread: the replaced words and a giant orange 13 on the left, Poe's Eldorado with numbered swaps on the right, the pages strip below" src="docs/readme/studio-light.webp" width="100%">
</p>

<table>
  <tr>
    <td width="50%"><img alt="BROKEN MONUMENT, pages 2 and 3: the reworked Ozymandias on black with an acid-green edge, facing its replaced words and a huge 13" src="docs/readme/studio-spread-1.webp"></td>
    <td width="50%"><img alt="ELDORADO 404, pages 2 and 3: the replaced words and a giant orange 13 on white, facing Poe's Eldorado with numbered swaps and an orange edge" src="docs/readme/studio-spread-3.webp"></td>
  </tr>
  <tr>
    <td><sub><b>Broken Monument.</b> Shelley's <i>Ozymandias</i>, on an A5 page.</sub></td>
    <td><sub><b>Eldorado 404.</b> Poe's <i>Eldorado</i>, on a 139.7 × 215.9 mm page.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img alt="REALMS OF NOISE, pages 2 and 3: the replaced words with a rotated cyan slab and an offset 15 on concrete grey, facing Keats's sonnet with cyan marks" src="docs/readme/studio-spread-4.webp"></td>
    <td width="50%"><img alt="GLITCH LONDON, pages 2 and 3: Rossetti's A Birthday with grainy acid-green marks, facing its replaced words, an acid-green bar and a violet 07 on black" src="docs/readme/studio-spread-2.webp"></td>
  </tr>
  <tr>
    <td><sub><b>Realms of Noise.</b> Keats, <i>On First Looking into Chapman's Homer</i>, on a 130 × 180 mm page.</sub></td>
    <td><sub><b>Glitch London.</b> Rossetti's <i>A Birthday</i>, on a 120 × 170 mm page.</sub></td>
  </tr>
</table>

<p align="center">
  <img alt="The studio in dark mode turning from the cover to the poem spread and a picture spread, then rotating a picture frame" src="docs/readme/studio-anim.webp" width="80%">
</p>

Reader formats export one PDF page per zine page at the finished size. Booklet formats are imposed onto sheets with
cut and fold marks; the export dialog previews the output.

<p align="center">
  <img alt="The Export dialog for OZYMANDIAS 404 MINI with Booklet sheet selected on A4 and cut, fold and registration marks switched on, previewing the imposed sheet with its eight numbered pages, half of them upside down" src="docs/readme/export-booklet-dialog.webp" width="100%">
</p>

<p align="center">
  <img alt="The exported booklet sheet of OZYMANDIAS 404 MINI: eight pages in black, signal orange, off-white and cyan imposed on one A4 sheet, the top row upside down, a solid cut line across the middle, dashed fold lines, corner marks and the folding instructions" src="docs/readme/export-booklet.webp" width="100%">
  <br>
  <sub>The exported sheet of <b>Ozymandias 404</b>, an 8-page mini zine: cut the solid line, fold on the dashed lines.</sub>
</p>

<p align="center">
  <img alt="Three pages of the exported REALMS OF NOISE reader PDF: the cover with a grey engraving, a cyan slab and an offset title, the Keats poem with cyan marks, and a black page with the Earth at night and LOST" src="docs/readme/export-reader.webp" width="80%">
  <br>
  <sub>Three pages of the exported reader PDF of <b>Realms of Noise</b>.</sub>
</p>

## Projects

A project groups texts, databases, groups, poems and zines, and exports as a single `.speculate` archive that another
installation can import. The bundled sample project, *What's in a Sci-Fi Poem*, contains 21 public-domain science
fiction books (1666 to 1935), 36 poems, a saved theme and ten zines; **Open the sample** on the Welcome screen imports
it. The in-app Wiki documents each feature with examples from the sample.

## How it works

```mermaid
flowchart LR
  A[Books and poems] --> B[Passages] --> C[Embeddings<br/>local Ollama] --> D[Observe<br/>the map] --> E[Groups] --> F[Compose] --> G[Zines<br/>print-ready PDF]
```

Speculate is two local programs: the desktop app (Electron, React and TypeScript) and a Python engine (FastAPI) that
owns the library, the passages, the vectors and the print pipeline. They communicate over an authenticated loopback
HTTP connection. Embeddings come from a local [Ollama](https://ollama.com) model (`nomic-embed-text` by default).
Ollama is needed to embed new databases and to embed a new query; existing maps, groups, compositions and zines open
without it.

All processing is local. Source files are referenced in place and not modified, and the library is a single folder
that Settings can back up and restore.

## Status

Version **1.1.0** for Windows x86-64. See the [release notes](docs/RELEASE_NOTES.md). The Windows package is an unsigned
zip and NSIS installer containing `Speculate.exe` with the Python engine beside it. The installer's install, upgrade
from 1.0.0 and uninstall were tested on a clean Windows in Windows Sandbox (see
[packaging/windows/README.md](packaging/windows/README.md)).
Speculate's source code is licensed under the [GNU GPL v3.0 or later](LICENSE); its own icons, sounds, docs and
pictures are under [CC BY 4.0](LICENSES/CC-BY-4.0.txt) (see [NOTICE](NOTICE)).

## Run from source

Prerequisites: Windows, Node 24, Python 3.11 or newer, and, to embed databases and run new searches, a running Ollama
with an embedding model.

```powershell
# the engine
Push-Location engine
python -m pip install -e ".[test]"
python -m spacy download en_core_web_sm
Pop-Location
ollama pull nomic-embed-text        # only needed to embed new databases

# the app
Push-Location desktop
npm ci
Pop-Location
```

1. Start the engine in one terminal (a development service on `127.0.0.1:8765`): `scripts\start_engine.ps1`
2. Start the app in a second: `cd desktop; npm run dev`
3. For design work without an engine or Ollama (invented content, in memory): `npm run dev:mock`

If PowerShell refuses scripts, run them as `powershell -NoProfile -ExecutionPolicy Bypass -File <script>`.
[desktop/README.md](desktop/README.md) lists every npm command and environment variable.

## Test

One command checks the app and the engine and exits non-zero on any failure: `npm ci`, typecheck, lint, the licence
audit, Vitest (unit, component, mock contract), the contract suite against a real engine, Playwright end-to-end tests
(Electron windows are hidden) and the engine's pytest suite. No step needs Ollama or the network apart from `npm ci`.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify_desktop.ps1 -PythonExecutable <path-to-python.exe>
```

It takes about an hour. [scripts/VERIFYING.md](scripts/VERIFYING.md) describes the steps, running several checkouts side
by side and the opt-in checks (real Ollama, packaged build, dependency advisories).

## Build the Windows package

From the repository root, with Node 24 and a Python 3.12 build environment that has PyInstaller and exactly the pins in
[packaging/windows/constraints.txt](packaging/windows/constraints.txt) (and no system site-packages):

```powershell
& $BuildPython packaging\windows\build_candidate.py --output <folder outside the repository> `
  --build-id <build-id> --release-version 1.1.0.0
```

The build freezes the engine, audits it for copyleft licences, builds the app with electron-builder, generates the
licence notices, verifies the package and runs the engine and release smoke tests. To ship the sample project, put the
`.speculate` file in `desktop/sample/` first (it is too large for Git; see [desktop/sample/README.md](desktop/sample/README.md)).
Details are in [packaging/windows/README.md](packaging/windows/README.md).

## Where data lives

Speculate keeps its library in one folder, `%LOCALAPPDATA%\Speculate\data-v2` (set `SPECULATE_DATA_ROOT` before starting the
engine to use another): the SQLite database, vector files, zine images and exports. Logs are in
`%LOCALAPPDATA%\Speculate\logs`. **Settings, Data** shows the folder, backs it up to a `.zip` and restores it. Keep
this data, imported books and your own poems out of Git; the repository ignores the usual places.

## Repository layout

| Folder | Contents |
|---|---|
| `desktop/` | The app: Electron, React and TypeScript, with its fonts, icons, sounds, in-app Wiki (`src/features/wiki/articles/`) and tests |
| `engine/` | The local Python engine (FastAPI). The package is `wisp_slice` and the executable `wisp-engine`; the app uses the `/v2` API in `wisp_slice/v2/` |
| `scripts/` | `verify_desktop.ps1`, `start_engine.ps1`, [VERIFYING.md](scripts/VERIFYING.md), CI checks (`ci/`) and the GitHub setup script (`github/`) |
| `packaging/windows/` | The Windows build, licence notice generation and smoke tests |
| `contracts/` | The engine's machine-readable launch and API contracts, checked by the engine tests and CI |
| `docs/` | [Engine contract](docs/domain-spec.md), [project file format](docs/project-archive-format.md), [effects how-to](docs/effects-howto.md), [release notes](docs/RELEASE_NOTES.md), the README pictures (`readme/`), and the committed screenshots and icon sources under `design/` |

## Licences and notices

Speculate's source code is free software under the [GNU General Public License v3.0 or later](LICENSE). The project's
own icons, sounds, documentation, wiki text and pictures are under [CC BY 4.0](LICENSES/CC-BY-4.0.txt); [NOTICE](NOTICE)
says how to credit them.

Every bundled asset (fonts, sounds, icons, pictures) is recorded in [ASSET_LICENSES.yml](ASSET_LICENSES.yml), with
attribution in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and the rules in [LICENSES/README.md](LICENSES/README.md).
The packaged app carries generated notices for its npm and Python packages (Settings, About). The sample's books and
poems are in the public domain, and the zines' pictures are public domain or CC0, each credited on its zine's colophon.
Security reports go through [SECURITY.md](SECURITY.md); contributions follow [CONTRIBUTING.md](CONTRIBUTING.md).
