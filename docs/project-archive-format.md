# The `.speculate` project archive

A `.speculate` file is one project, exported from Speculate so that it can be opened on another computer or sent to
another person. It is an ordinary **zip file** with a different extension. You can open it with any zip tool and read
everything in it: the book files are the originals, the texts are Markdown, the rest is JSON, JSON Lines, CSV and NumPy.

The format is deliberately **separate from Speculate's internal SQLite schema**. Export writes each kind of item through
an explicit mapping (`engine/wisp_slice/v2/archive.py`, class `Records`) and import reads it back through another
(`archive_import.py`); neither dumps tables. A column that is added, renamed or dropped in Speculate's database does not
change the archive, and an archive written today stays importable after the schema changes.

Current format version: **1** (prepared theme words, added after 1.0.0, are an optional addition within it). Code: `engine/wisp_slice/v2/archive*.py`. Tests: `engine/tests/v2/test_project_archive.py`.

## Layout

```
manifest.json
project.json                 the project: name, description, tags, items
tags.json                    tag names and colours used by anything in the archive
collections.json
sources/
  index.json                 one record per source (details, settings, which file)
  catalog.csv                the same, for people: readable in a spreadsheet, and by Sources -> Import details
  files/<sha12>-<name>       the original book files, byte for byte (left out when "leave out book files" is chosen)
texts/<slug>-<id6>/
  text.md                    the original text, exactly as stored (UTF-8, no header added)
  text.json                  title, authors, tags, details, page breaks, checksum of the original
  variants.json              every variant, its change log and its formatting and effects
  variants/NN-<name>.md      each variant's current text, for reading only (not read on import)
databases/<slug>-<id6>/
  database.json              title, description, tags, kind, embedding model, chunking, members
  passages.jsonl             one JSON object per passage, in map order
  vectors.npy                float32 matrix, one row per passage, same order (the search vectors)
  vectors.cluster.npy        only for a database built with the clustering instruction: a second matrix, same rows
  layouts/index.json         which layout and regions files there are
  layouts/<file>             the map layout and regions, one file each (JSON or NPY)
  theme-words/vocab.json     only when "Include prepared theme words" was on: what the word list was prepared from
  theme-words/vocab.npz      the prepared word list: the words and their 16-bit vectors (NumPy)
groups/<slug>-<id6>.json     a paragraph group: its query and its saved members
labels/<slug>-<id6>.json     a saved label of a database in the archive: its examples, counter-examples and seed
zines/<slug>-<id6>/zine.json
zines/images/<sha256>.<ext>  images the zines use
```

Every member except `manifest.json` is listed in the manifest with its SHA-256 and size.

## `manifest.json`

```json
{
  "format": "speculate-project",
  "format_version": 1,
  "written_by": {"app": "Speculate", "app_version": "0.10.0", "engine_schema": 8},
  "created_at": "2026-11-21T12:00:00.000Z",
  "project": {"id": "prj_...", "name": "Harbour project"},
  "options": {"include_book_files": true, "include_theme_words": true},
  "contents": {
    "sources":     [{"id", "title", "sha256", "size_bytes", "file"}],
    "collections": [{"id", "name"}],
    "texts":       [{"id", "title", "dir", "variants"}],
    "databases":   [{"id", "title", "dir", "passages", "embedding_model", "dimension", "theme_words"}],
    "groups":      [{"id", "name", "file"}],
    "labels":      [{"id", "name", "db_id", "file"}],
    "zines":       [{"id", "title", "dir"}],
    "images":      [{"sha256", "file"}]
  },
  "files": {"sources/files/ab12...-sea.txt": {"sha256": "...", "size": 1234}, "...": {}}
}
```

* `format_version` is an integer. A reader refuses a version higher than it knows, politely, and never guesses. New
  optional fields do not change the version; a change that old readers could misread does.
* `contents` is a summary for tools and for the import preview. The records themselves are in the files.
* `embedding_model` is the model each database was embedded with.

## Records

Ids are Speculate's own prefixed ULIDs (`src_...`, `edb_...`, `chk_...`, `txt_...`, `var_...`, `grp_...`, `zine_...`).
They are kept in the archive so references (a group's passages, a zine's compositions, a variant's parent) stay
consistent, and so an import can recognise something it already has.

**Source** (`sources/index.json`): `id`, `title`, `authors`, `tags`, `metadata` (the details, string to string),
`format` (`txt`, `epub` or `pdf`), `sha256` and `size_bytes` of the book file, `original_name`, `imported_at`, `trashed`,
`file` (member path, or `null` when book files were left out), and **`settings`**, an object for per-source settings that
later features add (for example passage exclusions). Importers ignore settings they do not know. The engine has hooks,
`source_settings_exporters` and `source_settings_importers` in `archive.py`, for a feature to write and restore its
own settings without changing the format.

**Text** (`text.json` + `text.md` + `variants.json`): the original text is `text.md`, verified against
`original_sha256`. Each variant has `id`, `parent_id`, `name`, `group_id`, `base_text` (omitted when it equals the
original, with `base_is_original: true`), `current_text`, `base_format` and `current_format` (the formatting layer,
including `block.effects` with every mark, passage and text effect setting, and the per-run styles), `page_breaks`,
`revision`, `mark_theme`, `passage_theme`, and `changes`: the whole append-only log (`id`, `revision`, `kind`,
`char_start`, `char_end`, `before`, `after`, `pos`, the group, passage and rank it came from, `undoes`, `created_at`).

**Database** (`database.json`, `passages.jsonl`, `vectors.npy`): `embedding` holds `model`, `model_digest`,
`dimension` and `options` (see below); `chunking`, `kind` (`sources` or `collection`) with `collection_id`, `members` (which sources, the SHA-256
each had when embedded). A line of `passages.jsonl`: `id`, `source_id`, `seq`, `global_seq`, `row` (the passage's row in
`vectors.npy`), `text`, `char_start`, `char_end`, `page_start`, `page_end`, `section_label`, `source_snapshot` (the
title, authors, tags and details the source had when embedded). Passage text travels inside the database even when
book files are left out.

**Build options** (0.11.0, optional): `embedding.options` is `{"hide_names": bool, "clustering": bool}`, how the
database was built. `hide_names`: names of people and places were replaced by neutral words in the text the embedder
read; the passages in `passages.jsonl` are the real text either way, so this changes nothing a reader shows and is
recorded so that more passages added later are embedded the same way. `clustering`: every passage was also embedded under
the model's clustering instruction; that second matrix is `vectors.cluster.npy` (named by `cluster_vectors` in
`database.json`), row for row with `vectors.npy`, float32, the same shape. The map and its regions are arranged from it
(a layout's manifest says `"vectors": "clustering"`); searches use `vectors.npy` only. An archive that says
`clustering` without a matching second matrix is refused as damaged. A database without the field was built with neither
option. Both options change a database's `content_key`, so a database that differs only in its options is a different
database on import; a database with neither option keeps the key it always had.
**Saved themes** (3A): a database's `database.json` also has `themes`, a list of `{name, spec, created_at}` (`spec` is
`{phrases, search, passage_ids, contrast}`; `passage_ids` are carried to the ids the passages have after import). A name the
importing database already has is kept as it is. The word vectors a theme's lists need are a cache on disk and do not
travel unless the export option **Include prepared theme words** is on (see below); without them the importing library
prepares them again the first time a saved theme is opened (a background job, shown in Jobs).

**Prepared theme words** (after 1.0.0, optional, on by default when available): the export dialog offers the word list of a
database when the project has a saved theme for it and the list is prepared and current. `database.json` then has
`theme_words` (`{"dir": "theme-words", "words": <count>, "bytes": <size>}`) and the contents entry has `theme_words`
(the word count). The two members are the engine's own cache files, byte for byte. `vocab.json` records what the list
was prepared from: `version`, `template`, `model`, `model_digest`, `dimension`, `words`, and `fingerprint` (a hash over
the database's passages in map order, as `id|source_id|length of text|char_start`, with the model and the word-counting
versions). The members are listed in the manifest with SHA-256 and size and checked like every other member.
On import the list is restored under the new database's id only if it fits that database as it arrived: same
`version` and `template` as this Speculate, the same `model` and `model_digest` as the imported database, the same
`dimension`, a `words` count that matches the file, and a `fingerprint` that equals the one recomputed from the
archive's own `passages.jsonl`. Because ids can change on import, the stored fingerprint is then rewritten for the
passage and source ids the database has now. A list that does not fit (another model build, an older word-counting
version, a damaged file) is dropped without an error and the words are prepared on first use, exactly as when the
option was off. A reader that does not know `theme_words` ignores the field; the two members are listed in the manifest like any
others, so it still opens the archive and imports the database as before.

**Layouts** (`layouts/`): every layout and regions file the database has for its current passages, copied as they are,
whatever mode or parameters they were computed with (JSON for manifests and regions, NPY for coordinates and graphs).
`index.json` lists the files and, for each `*.layout.json`, its manifest. They are caches: the engine uses one only
when its own checks pass (same passage ids, same model, same algorithm and library versions), and recomputes
otherwise, so a layout from a different Speculate or UMAP version is harmless. New layout modes need no change to the
format: their files are carried like the rest.

**Group**: `name`, `description`, `db_id`, `query`, `query_text`, `model`, `top_n`, `per_source`, and `members`
(`chunk_id`, `rank`, `score`, `excluded`).

**Label** (saved labels, added in Speculate 0.11.0; an optional `contents.labels` list, so an older reader that does not
know it still reads everything else): `name`, `description`, `db_id`, `like` and `unlike` (lists of passage ids of
that database, the examples and counter-examples), `seed` (null, or `field`, `field_label`, `value`, `label`,
`others_as_counter`, `like_sources`, `unlike_sources`: the book tag or source field the label was started from and the
source ids it stood for) and `content_key`. A label belongs to its database and every label of an exported database
travels with it. On import the passage ids are mapped like a group's members, the source ids like the database's
sources, and a name that is already taken in that database becomes "Name (2)". The score is not stored: it is
computed from the database's search vectors (`vectors.npy`) as the mean of the examples minus the mean of the
counter-examples.

**Collection** (`collections.json`): `name`, `description`, `tags`, and `members` (`source_id`, `added_at`,
`removed_at`).

**Zine** (`zine.json`): `title`, `description`, `format`, `page_size`, `custom_mm`, `theme`, `pages` (the freeform
page model: frames refer to variants by `variant_id`, to groups by `group_id`, to images by `asset_id`), `riso`,
`revision`, and `images`. Fonts: zines use the typefaces that ship with Speculate by name, so no font files are
packed; `zines/fonts/` is reserved for custom fonts if a later version adds them.

**Project** (`project.json`): `id`, `name`, `description`, `tags`, and `items` (`kind`, `id`, `added_at`), the project's
own items. Things an item depends on (the sources of a database, the texts a zine uses, the database a group was
made from) are exported too, but are not project items.

## What export includes

The project's items (not those in the Trash), plus what they depend on: a database brings its sources (and its
collection), a group its database, a text its variants and their groups, a zine the texts, groups and images it uses.
Not exported: the Trash, search history and recents, finished zine PDF exports, and the engine's internal job records.

## Import

Import **merges** into the library and never replaces anything. It opens the archive as untrusted input, checks
every checksum before writing anything, then writes in one transaction. A failure or cancel leaves the library as it
was. The preview (before anything is written) says what will be added, reused and renamed.

* **Sources** are matched by SHA-256. A book the library already has (any path) is reused: its row, its details and its
  tags stay as they are, and the imported passages point at it. Otherwise the file is copied into the library's data
  folder (`imported/`) and a source is added; with no file in the archive the source is added as *missing*, to relink.
* **Tags** merge by name, case-insensitively. An existing tag keeps its spelling and colour.
* **Names**: a collection, database, group, text, zine or project whose name an existing one already has becomes
  "Name (2)" (then 3, ...). Source titles are not renamed.
* **Same id**: ids are globally unique, so an item whose id is already in the library is *the same item*. If its content
  is identical it is reused and nothing is added, so importing the same archive twice adds nothing (the preview
  says "already in your library"). If it differs (it was edited since), the archive's version is added as a **new item
  with fresh ids** and a "(2)" name: nothing is overwritten and nothing is lost. Ids of passages, variants and changes
  are kept when free and replaced when they would clash.
* **Embedding models**: the map, regions, groups and compositions work at once. New searches and embedding more
  need the model each database was embedded with. The preview and the result report, per model, whether it is ready,
  not installed in Ollama, Ollama is not running, or not offered by this Speculate.

## Safety

The reader treats the file as hostile: only stored and deflate members; no encryption, links, absolute or `..` paths,
backslashes, drive letters or control characters; no member the manifest does not list; every listed member present with
the stated size and checksum; limits on member count (200,000), JSON (1 GiB), book files (2 GiB), images (64 MiB),
vectors (8 GiB), total (64 GiB), and a compression-ratio limit against zip bombs. Files are written only inside the
library's data folder, under names the engine builds itself.

## Compatibility

* A reader refuses a `format_version` higher than its own: "This project was saved by a newer version of Speculate...
  Update Speculate, then open it again."
* Readers ignore members and fields they do not know. Writers only add optional fields within a version.
* Version 1 is the first version. Build options (0.11.0) did not need a new version: an older reader (0.10.x) ignores
  `embedding.options`, `cluster_vectors` and `vectors.cluster.npy` and imports the database as if it had been built
  with neither option. That is safe: the passages and the search vectors are complete and consistent, searches, groups
  and compositions work, and the carried layouts are used only when their own checks pass (a layout fitted to the
  clustering vectors is accepted by such a reader as a cache and shows the map as it was arranged). What an older reader
  loses is the memory of the options: passages added to that database later are embedded as written, and there is no
  second vector set. Newer readers restore both.
