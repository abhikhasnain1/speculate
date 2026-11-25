<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/banner-dark.svg">
    <img alt="Speculate: a computational co-creative tool" src="docs/readme/banner-light.svg" width="100%">
  </picture>
</p>

<p align="center">
  <img alt="Version 1.0.0" src="https://img.shields.io/badge/version-1.0.0-111111?style=flat-square">
  <img alt="Windows x86-64" src="https://img.shields.io/badge/platform-Windows%20x86--64-5B5F6B?style=flat-square">
  <img alt="Local-first" src="https://img.shields.io/badge/local--first-nothing%20is%20uploaded-7C3AED?style=flat-square">
  <img alt="Embeddings with Ollama" src="https://img.shields.io/badge/embeddings-Ollama-4D7C0F?style=flat-square">
</p>

<p align="center">
  <b>Steer procedural compositions with words from vector-embedded passages.</b><br>
  <b>Give your new textual artefacts a handheld home as printed zines.</b>
</p>

Speculate is a computational co-creative tool for writing with other people's words. An embedding model reads your
books and maps every passage by meaning. You search that map, gather passages, then rework a poem by swapping its words
for words of the same grammatical kind drawn from them. You choose each one, and each one stays cited to its source.
Steer toward a theme, test whether the poem really moved, and print the result as a zine.

<p align="center">
  <img alt="A 3D map of 17,944 passages from 21 science fiction books turning slowly, its clusters in orange, blue, violet, green and red" src="docs/readme/observe-3d-anim.webp" width="100%">
</p>

## Download

**[Download Speculate 1.0.0 for Windows](https://github.com/abhikhasnain1/speculate/releases/latest)**: the installer,
`Speculate-Setup-1.0.0.exe`, or the same app as a zip to unpack and run, `Speculate-1.0.0-win-x64.zip`. For 64-bit
Windows 10 or 11.

1. Run the installer. It installs for your account only, so it needs no administrator rights, and adds Speculate to
   the Start menu. Windows may say *Windows protected your PC* because the app is not signed yet: choose **More info**,
   then **Run anyway**.
2. Open Speculate and choose **Open the sample** to start with a ready-made project.
3. To embed your own books and run new searches, install [Ollama](https://ollama.com), then run
   `ollama pull nomic-embed-text` in a terminal once. Everything in the sample opens without it.

## A reading machine, a writing desk and a print studio

### Observe: ask the library a question

Every passage of every book becomes a point on a map, placed by what it means rather than the words it uses. Type
*a machine that thinks*, *machine ↔ nature* or *sea + storm − calm*, and the closest passages light up,
numbered, with the text beside them. Turn the map in 3D, group it by theme, colour it by region, decade or author, and
find the outliers, the bridges and the words that make a book read the way it does. Save what you find as a group of
passages.

<table>
  <tr>
    <td width="50%"><img alt="The Theme words panel for the theme Machines and apparatus: words such as mechanics, electrical, electrician, wiring and Edison, each marked steady, beside the map" src="docs/readme/observe-theme-words.webp"></td>
    <td width="50%"><img alt="The Positions chart for 'a machine that thinks': one lane per book with its chapters, the fourteen best passages placed by position and score, and the passages listed beside it" src="docs/readme/observe-positions.webp"></td>
  </tr>
  <tr>
    <td><sub><b>Theme words.</b> The words that carry a theme, <i>machines and apparatus</i>, across the library, with how steady each one is.</sub></td>
    <td><sub><b>Positions.</b> Where the passages closest to <i>a machine that thinks</i> sit in each book, chapter by chapter.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img alt="The Compare board with six searches side by side: a machine that thinks, a city in ruins under a dead sun, the calm of a still night at sea, a monster made by science, a voyage beyond the atmosphere, a society with no poverty" src="docs/readme/observe-compare.webp"></td>
    <td width="50%"><img alt="An axis search from machine to nature: every passage placed along the axis as a dense bell, the words on the line above it, and the passages nearest the nature end listed beside it" src="docs/readme/observe-axis.webp"></td>
  </tr>
  <tr>
    <td><sub><b>Compare.</b> Six searches side by side, from <i>a machine that thinks</i> to <i>a society with no poverty</i>.</sub></td>
    <td><sub><b>Axis.</b> Every passage placed between <i>machine</i> and <i>nature</i>, with the words that sit along the line.</sub></td>
  </tr>
</table>

### Compose: rework a poem with borrowed words

Open a poem and click a word: Speculate offers a word of the same part of speech, in the same form, taken from the
passages of a group you chose. Click again for the next one, or right-click for the full list, the source passage and
the word's grammar. Lean the swaps toward a theme such as *machines and apparatus*, and a drift meter says whether the
poem has really moved.

<table>
  <tr>
    <td width="50%"><img alt="Blake's London in Compose with words swapped for words from utopian novels, marked in rough orange-red, and the source passages beside the poem" src="docs/readme/compose-light.webp"></td>
    <td width="50%"><img alt="Shelley's Ozymandias in Compose with thirteen words swapped, marked in violet, and the source passages beside the poem with their words marked in green" src="docs/readme/compose.webp"></td>
  </tr>
  <tr>
    <td><sub>Blake's <i>London</i>, reworked with words from utopias: <i>marks of service, marks of bureaucracy</i>.</sub></td>
    <td><sub>Shelley's <i>Ozymandias</i>, reworked with words from stories about the last person alive.</sub></td>
  </tr>
</table>

Then decide how the new words look: underlined, boxed, rounded, struck through with a ghost of the original, bleeding
like ink, ticked in the margin or numbered like citations, and pushed off register, jittered, skewed, wobbled or
roughened with grain.

<table>
  <tr>
    <td width="50%"><img alt="London in Compose in light mode with the Effects panel open: word highlight styles from underline to struck ghost, and the experimental sliders for misregistration, ink bleed, grain, roughness, wobble, jitter and skew; the swapped words bleed in orange-red" src="docs/readme/compose-effects-panel-light.webp"></td>
    <td width="50%"><img alt="Ozymandias in Compose in dark mode with the Effects panel open: the word highlight styles and the experimental sliders; the swapped words bleed in acid green" src="docs/readme/compose-effects-panel.webp"></td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img alt="London cycling through word effects in orange-red on white" src="docs/readme/effects-anim-light.webp"></td>
    <td width="50%"><img alt="Ozymandias cycling through word effects in violet and acid green: underline, block, rounded block, struck ghost, ink bleed, then growing misregistration and a glitch with jitter, skew, wobble and grain" src="docs/readme/effects-anim.webp"></td>
  </tr>
</table>

### Zines: lay it out and print it

A freeform studio for 8-page and 16-page fold-and-cut zines or reader PDFs, at any page size. Place the poem, and a
Context frame beside it that lines up each original word with the word that replaced it. Add pictures with mono,
duotone and halftone filters, text, blocks and rules, rotate and overlap them, and export a reader PDF or a booklet
sheet ready to cut and fold.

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

Export a reader PDF at the finished page size, or a booklet sheet imposed with cut and fold marks. The dialog shows
the pages as they will print.

<p align="center">
  <img alt="The Export dialog for ELDORADO 404 on Reader PDF, previewing the cover with a giant ELDO RADO 404, the page of replaced words with an orange 13, the poem and a picture page" src="docs/readme/export-dialog.webp" width="100%">
</p>

<p align="center">
  <img alt="Three pages of the exported REALMS OF NOISE reader PDF: the cover with a grey engraving, a cyan slab and an offset title, the Keats poem with cyan marks, and a black page with the Earth at night and LOST" src="docs/readme/export-reader.webp" width="100%">
  <br>
  <sub>Pages from the exported reader PDF of <b>Realms of Noise</b>.</sub>
</p>

### Projects and the sample

A project keeps its texts, databases, groups, poems and zines together and travels between computers as one
`.speculate` file. **Open the sample** on the Welcome screen loads *What's in a Sci-Fi Poem*: 21 public-domain science
fiction books, 36 poems, a saved theme and five zines. The in-app Wiki walks through every feature with worked
examples on it.

## How it works

```mermaid
flowchart LR
  A[Books and poems] --> B[Passages] --> C[Embeddings<br/>local Ollama] --> D[Observe<br/>the map] --> E[Groups] --> F[Compose] --> G[Zines<br/>print-ready PDF]
```

Speculate is two local programs: the desktop app (Electron, React and TypeScript) and a Python engine (FastAPI) that
owns the library, the passages, the vectors and the print pipeline. They talk over a private loopback connection.
Embeddings come from a local [Ollama](https://ollama.com) model (`nomic-embed-text` by default). Ollama is needed to
embed new databases and to read a new search; opening maps, groups, compositions and zines works without it.

**Nothing leaves your computer.** Source files are referenced in place and never changed, and the library lives in one
folder you can back up and restore from Settings.

## Status

Version **1.0.0** for Windows x86-64. See the [release notes](docs/RELEASE_NOTES.md). The Windows package is an unsigned
zip and NSIS installer containing `Speculate.exe` with the Python engine beside it; the installer's install, upgrade and
uninstall cycle has not been run on a clean machine yet (see [packaging/windows/README.md](packaging/windows/README.md)).
The project has no source-code licence yet, so no open-source grant should be inferred from the repository.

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
  --build-id <build-id> --release-version 1.0.0.0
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

Every bundled asset (fonts, sounds, icons, pictures) is recorded in [ASSET_LICENSES.yml](ASSET_LICENSES.yml), with
attribution in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and the rules in [LICENSES/README.md](LICENSES/README.md).
The packaged app carries generated notices for its npm and Python packages (Settings, About). The sample's books and
poems are in the public domain, and the zines' pictures are public domain or CC0, each credited on its zine's colophon.
Security reports go through [SECURITY.md](SECURITY.md); contributions follow [CONTRIBUTING.md](CONTRIBUTING.md).
