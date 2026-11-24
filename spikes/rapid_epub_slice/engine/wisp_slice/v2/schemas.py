"""Typed request and response models for the /v2 OpenAPI document.

Wire formats are unchanged. Request models are *lenient*: each field is `Any` at runtime (so the engine's own
validators keep producing their specific error codes) but carries a precise JSON schema (`WithJsonSchema`), which
is what openapi-typescript reads. Handlers receive `model.model_dump(exclude_unset=True)`, i.e. exactly the keys
the client sent. Response models only *describe* what handlers already return (they are attached with
`responses=`, never `response_model=`), so serialisation is untouched.
"""
from __future__ import annotations

from typing import Annotated, Any, Optional

from pydantic import BaseModel, ConfigDict, Field, WithJsonSchema

from .compose import MARK_THEMES, PASSAGE_THEMES


def J(schema: dict) -> Any:
    return Annotated[Any, WithJsonSchema(schema)]


def nullable(schema: dict) -> dict:
    return {"anyOf": [schema, {"type": "null"}]}


Str = J({"type": "string"})
Int = J({"type": "integer"})
Num = J({"type": "number"})
Bool = J({"type": "boolean"})
StrList = J({"type": "array", "items": {"type": "string"}})
IntList = J({"type": "array", "items": {"type": "integer"}})
StrMap = J({"type": "object", "additionalProperties": {"type": "string"}})
Obj = J({"type": "object", "additionalProperties": True})
ObjList = J({"type": "array", "items": {"type": "object", "additionalProperties": True}})
AnyVal = J({})
MarkTheme = J({"type": "string", "enum": list(MARK_THEMES)})
PassageTheme = J({"type": "string", "enum": list(PASSAGE_THEMES)})


class In(BaseModel):
    """Lenient request model: unknown keys are kept so the engine can reject them with its own error."""
    model_config = ConfigDict(extra="allow", protected_namespaces=())

    def raw(self) -> dict:
        return self.model_dump(exclude_unset=True)


class Out(BaseModel):
    """Documentation-only response model (extra keys allowed)."""
    model_config = ConfigDict(extra="allow", protected_namespaces=())


def nz(model_name: str):  # pragma: no cover - helper for readability
    return model_name


# ----------------------------------------------------------------------------------------------- errors
class ErrorBody(Out):
    code: str
    message: str
    details: Optional[dict[str, Any]] = None


class ErrorDetail(Out):
    code: str
    message: str
    context: Optional[dict[str, Any]] = None


class ErrorEnvelope(Out):
    error: ErrorBody
    detail: Optional[ErrorDetail] = None


# ----------------------------------------------------------------------------------------------- requests
class ImportSourcesIn(In):
    paths: Optional[StrList] = None


class ImportFolderIn(In):
    path: Optional[Str] = None
    name: Optional[Str] = None
    prefer: Optional[J({"type": "string", "enum": ["both", "epub", "txt"]})] = None
    author_from_folder: Optional[Bool] = None


class ImportFolderPreviewIn(In):
    path: Optional[Str] = None


class ImportTextsFolderIn(In):
    path: Optional[Str] = None
    preview: Optional[Bool] = None


class ImportCatalogIn(In):
    path: Optional[Str] = None
    apply: Optional[Bool] = None
    set_names: Optional[Bool] = None
    overwrite: Optional[Bool] = None


BuildOptionsIn = J({"type": "object", "properties": {"hide_names": {"type": "boolean"}, "clustering": {"type": "boolean"}},
                    "additionalProperties": False,
                    "description": "hide_names: names of people and places are replaced by neutral words in the text the embedder reads. "
                                   "clustering: every passage is also embedded under the model's clustering instruction, for the map and regions."})


class EstimateIn(In):
    source_ids: Optional[StrList] = None
    chunking: Optional[Obj] = None
    model: Optional[Str] = None
    options: Optional[BuildOptionsIn] = None


class PatchSourceIn(In):
    title: Optional[Str] = None
    authors: Optional[StrList] = None
    tags: Optional[StrList] = None
    metadata: Optional[StrMap] = None


class RelinkIn(In):
    path: Optional[Str] = None
    accept_changed: Optional[Bool] = None


class CreateCollectionIn(In):
    name: Optional[Str] = None
    description: Optional[Str] = None
    tags: Optional[StrList] = None
    source_ids: Optional[StrList] = None


class PatchCollectionIn(In):
    name: Optional[Str] = None
    description: Optional[Str] = None
    tags: Optional[StrList] = None


class SourceIdsIn(In):
    source_ids: Optional[StrList] = None


class ChunkingSpec(Out):
    mode: str
    size: Optional[int] = None


class CreateDatabaseIn(In):
    title: Optional[Str] = None
    description: Optional[Str] = None
    tags: Optional[StrList] = None
    model: Optional[Str] = None
    chunking: Optional[J({"type": "object", "properties": {"mode": {"type": "string", "enum": ["paragraph", "sentences"]},
                                                           "size": {"type": "integer", "minimum": 1, "maximum": 50}},
                          "required": ["mode"]})] = None
    source_ids: Optional[StrList] = None
    collection_id: Optional[Str] = None
    options: Optional[BuildOptionsIn] = None


class RebuildDatabaseIn(In):
    options: Optional[BuildOptionsIn] = None


class PatchDatabaseIn(In):
    title: Optional[Str] = None
    description: Optional[Str] = None
    tags: Optional[StrList] = None
    pinned: Optional[Bool] = None
    sort_order: Optional[Int] = None


QuerySpecSchema = {"type": "object", "additionalProperties": True,
                   "description": "{kind:'text',text} | {kind:'arithmetic',terms:[{text,weight}]} | {kind:'axis',negative,positive,anchor?} | {kind:'both',terms:[text]} | {kind:'examples',like:[chunk_id],unlike?:[chunk_id]} | {kind:'contrast',target:[source_id],against?:[source_id]} | {kind:'surprise',scope:'neighbours'|'book',near?} | {kind:'region',level:'coarse'|'fine',region:int,label?,grouping?:'source'|'theme'} | {kind:'bridge',level?:'coarse'|'fine',between?:[region,region],labels?:[text,text],grouping?:'source'|'theme'}"}


MustContainSchema = {"type": "object", "additionalProperties": True,
                     "description": "{text, mode?: 'word'|'phrase'}: case-insensitive, whole words. word: every word of the text appears "
                                    "(any order); phrase: the words appear one after the other. Applied before top N."}


class QueryIn(In):
    query: Optional[J(QuerySpecSchema)] = None
    top_n: Optional[Int] = None
    per_source: Optional[Bool] = None
    diversify: Optional[Bool] = None
    include_all_scores: Optional[Bool] = None
    only_sources: Optional[StrList] = None
    must_contain: Optional[J(MustContainSchema)] = None


class KeywordsIn(In):
    region: Optional[J({"type": "object", "additionalProperties": True,
                        "description": "{level: 'coarse'|'fine', region: id, grouping?: 'source'|'theme'}: the passages of one region (ids belong to the arrangement)."})] = None
    only_sources: Optional[StrList] = None
    must_contain: Optional[J(MustContainSchema)] = None
    group_id: Optional[Str] = None
    chunk_ids: Optional[StrList] = None
    limit: Optional[Int] = None
    min_count: Optional[Int] = None


class CompareIn(In):
    cells: Optional[ObjList] = None


class CreateGroupIn(In):
    name: Optional[Str] = None
    description: Optional[Str] = None
    db_id: Optional[Str] = None
    query: Optional[J(QuerySpecSchema)] = None
    top_n: Optional[Int] = None
    per_source: Optional[Bool] = None
    diversify: Optional[Bool] = None
    excluded_chunk_ids: Optional[StrList] = None
    only_sources: Optional[StrList] = None
    must_contain: Optional[J(MustContainSchema)] = None


class PatchGroupIn(In):
    name: Optional[Str] = None
    description: Optional[Str] = None


class CreateTextIn(In):
    title: Optional[Str] = None
    authors: Optional[StrList] = None
    tags: Optional[StrList] = None
    metadata: Optional[StrMap] = None
    text: Optional[Str] = None
    path: Optional[Str] = None
    detect_pages: Optional[Bool] = None


class PatchTextIn(In):
    title: Optional[Str] = None
    authors: Optional[StrList] = None
    tags: Optional[StrList] = None
    metadata: Optional[StrMap] = None
    page_breaks: Optional[IntList] = None


class CreateVariantIn(In):
    name: Optional[Str] = None
    parent_variant_id: Optional[Str] = None
    group_id: Optional[Str] = None


class PatchVariantIn(In):
    name: Optional[Str] = None
    mark_theme: Optional[MarkTheme] = None
    passage_theme: Optional[PassageTheme] = None


SteerSchema = {"type": "object", "additionalProperties": False,
               "description": "Theme steering (opt-in): exactly one of theme_id (a saved theme), label_id (a saved label), phrases "
                              "(typed phrases) or theme (a full theme spec), and strength 0 to 1 (default 0.6).",
               "properties": {"theme_id": {"type": "string"}, "label_id": {"type": "string"},
                              "phrases": {"type": "array", "items": {"type": "string"}},
                              "theme": {"type": "object", "additionalProperties": True},
                              "strength": {"type": "number"}}}
Steer = J(SteerSchema)


class CycleIn(In):
    expected_revision: Optional[Int] = None
    char_start: Optional[Int] = None
    char_end: Optional[Int] = None
    group_id: Optional[Str] = None
    direction: Optional[J({"type": "string", "enum": ["next", "prev"]})] = None
    keep_form: Optional[Bool] = None
    steer: Optional[Steer] = None


class EditIn(In):
    expected_revision: Optional[Int] = None
    char_start: Optional[Int] = None
    char_end: Optional[Int] = None
    replacement: Optional[Str] = None


class PageBreaksIn(In):
    expected_revision: Optional[Int] = None
    offsets: Optional[IntList] = None


class UndoIn(In):
    expected_revision: Optional[Int] = None


class CreateProjectIn(In):
    name: Optional[Str] = None
    description: Optional[Str] = None
    tags: Optional[StrList] = None


class ProjectItemIn(In):
    item_kind: Optional[J({"type": "string", "enum": ["source", "collection", "db", "group", "text", "variant", "zine"]})] = None
    item_id: Optional[Str] = None


class TrashBulkItemIn(In):
    kind: Optional[Str] = None
    id: Optional[Str] = None


class TrashBulkIn(In):
    action: Optional[J({"type": "string", "enum": ["delete", "restore"]})] = None
    items: Optional[list[TrashBulkItemIn]] = None


class ProjectBulkIn(In):
    items: Optional[list[ProjectItemIn]] = None


class CreateZineIn(In):
    title: Optional[Str] = None
    description: Optional[Str] = None
    format: Optional[J({"type": "string", "enum": ["mini8", "two_sheet16", "reader"]})] = None
    page_size: Optional[Str] = None
    custom_mm: Optional[J(nullable({"type": "object", "properties": {"w_mm": {"type": "number"}, "h_mm": {"type": "number"}}}))] = None
    theme: Optional[Obj] = None
    pages: Optional[ObjList] = None
    riso: Optional[J({"type": "object", "properties": {
        "enabled": {"type": "boolean"}, "inks": {"type": "array", "items": {"type": "string"}, "maxItems": 3},
        "paper": {"type": "string"}}})] = None
    version: Optional[J({"type": "integer", "enum": [2]})] = None


class PatchZineIn(CreateZineIn):
    expected_revision: Optional[Int] = None


class UpgradeZineIn(In):
    expected_revision: Optional[Int] = None


class AddPageIn(In):
    expected_revision: Optional[Int] = None
    layout: Optional[J({"type": "string", "enum": ["blank", "cover", "text", "text_image", "image_full", "composition", "context"]})] = None
    index: Optional[Int] = None
    replace: Optional[Bool] = None
    params: Optional[Obj] = None


class ZineAssetIn(In):
    path: Optional[Str] = None


# ----------------------------------------------------------------------------------------------- responses: library
class Source(Out):
    id: str
    path: str
    format: str
    sha256: str
    size_bytes: int
    title: str
    authors: list[str]
    tags: list[str]
    metadata: dict[str, str]
    status: str
    imported_at: str
    deleted_at: Optional[str] = None
    collections: Optional[list[dict[str, str]]] = None
    databases: Optional[list[dict[str, str]]] = None
    already_imported: Optional[bool] = None
    has_exclusions: Optional[bool] = None


class Collection(Out):
    id: str
    name: str
    description: str
    tags: list[str]
    created_at: str
    deleted_at: Optional[str] = None
    member_count: int
    sources: Optional[list[Source]] = None


class ImportSourcesOut(Out):
    sources: list[Source]
    errors: list[dict[str, Any]]


class ImportFolderOut(Out):
    collection: Collection
    sources: list[Source]
    unsupported: list[str]
    errors: list[dict[str, Any]]
    left_out: Optional[list[str]] = None
    mobi: Optional[list[str]] = None


class ImportFolderPreviewOut(Out):
    path: str
    name: str
    total_files: int
    formats: dict[str, int]
    subfolders: int
    same_book_pairs: int
    unsupported: list[str]
    unsupported_count: int
    already_imported: int
    would_import: dict[str, int]
    author_folders: list[str]
    mobi: Optional[list[str]] = None
    mobi_count: Optional[int] = None


class ImportTextsFolderOut(Out):
    preview: bool
    found: int
    would_add: list[dict[str, Any]]
    texts: list[EditableText]
    already_imported: list[str]
    skipped: list[dict[str, Any]]
    errors: list[dict[str, Any]]


class ImportCatalogOut(Out):
    applied: bool
    rows: int
    columns: list[str]
    detail_columns: list[str]
    matched_rows: int
    matches: list[dict[str, Any]]
    unmatched: list[dict[str, Any]]
    matched_sources: int
    sources_changed: int
    updated_sources: int


class EstimateOut(Out):
    sources: list[dict[str, Any]]
    words: int
    passages: int
    skipped: int
    exact: bool
    embedding_passes: int = 1                    # 2 when the clustering set is also made: embedding takes about twice as long
    vector_bytes: Optional[int] = None           # disk the vectors will take (passages x dimensions x 4 bytes x passes), when the model is known
    hide_names: bool = False


class CleanupOut(Out):
    source_id: str
    min_passage_words: int
    passages: int
    kept_passages: int
    skipped_count: int
    counts: dict[str, int]
    skipped: list[dict[str, Any]]
    has_more: bool


class SourceList(Out):
    sources: list[Source]


class SourceOne(Out):
    source: Source


class SourceTextOut(Out):
    source_id: str
    text: str
    offset: int
    next_offset: Optional[int] = None
    total: int


class CollectionList(Out):
    collections: list[Collection]


class CollectionOne(Out):
    collection: Collection


class Job(Out):
    id: str
    db_id: Optional[str] = None
    zine_id: Optional[str] = None
    kind: str
    status: str
    progress: dict[str, Any]
    error: Optional[dict[str, Any]] = None
    result: Optional[dict[str, Any]] = None
    created_at: str
    started_at: Optional[str] = None
    finished_at: Optional[str] = None
    updated_at: str


class JobOne(Out):
    job: Job


class DatabaseOptions(Out):
    hide_names: bool
    clustering: bool


class EmbeddingDatabase(Out):
    id: str
    title: str
    description: str
    tags: list[str]
    kind: str
    collection_id: Optional[str] = None
    model: str
    model_digest: str
    chunking: dict[str, Any]
    dimension: int
    pinned: bool
    sort_order: int
    created_at: str
    deleted_at: Optional[str] = None
    member_count: int
    chunk_count: int
    out_of_date: bool
    pending_members: int
    removed_members: int
    latest_job: Optional[Job] = None
    passages_out_of_date: Optional[int] = None
    options: Optional[DatabaseOptions] = None    # how the database was built (3D); absent only in old clients' mocks
    source_titles: list[str]
    collection_name: Optional[str] = None


class DatabaseList(Out):
    databases: list[EmbeddingDatabase]


class DatabaseOne(Out):
    database: EmbeddingDatabase


class DatabaseJobOut(Out):
    database: EmbeddingDatabase
    job: Job


class ModelInfo(Out):
    name: str
    dimension: int
    digest: Optional[str] = None
    available: bool
    clustering: bool = False                     # the model has a clustering instruction, so a database can be built with the second vector set
    error: Optional[dict[str, Any]] = None


class ModelsOut(Out):
    models: list[ModelInfo]
    healthy: bool
    health: dict[str, Any]


class Chunk(Out):
    id: str
    db_id: str
    source_id: str
    seq: int
    global_seq: int
    text: str
    char_start: int
    char_end: int
    page_start: Optional[int] = None
    page_end: Optional[int] = None
    section_label: Optional[str] = None
    source_snapshot: Optional[dict[str, Any]] = None
    vector_batch: Optional[str] = None
    vector_row: Optional[int] = None
    neighbours: Optional[dict[str, Optional[str]]] = None


class ChunkList(Out):
    db_id: str
    total: int
    offset: int
    limit: int
    chunks: list[Chunk]


class ChunkOne(Out):
    chunk: Chunk


class MapPoint(Out):
    chunk_id: str
    x: float
    y: float
    z: float
    source_id: str
    seq: int


class MapOut(Out):
    db_id: str
    chunk_count: int
    model: str
    cached: bool
    points: list[MapPoint]
    edges: Optional[list[list[int]]] = None
    k: Optional[int] = None
    layout: str = "pca"                          # "umap" (similar together) or "pca" (broad spread): what `points` holds
    layout_status: str = "unavailable"           # ready | computing | failed | unavailable
    layout_job_id: Optional[str] = None          # the running layout job, while layout_status is "computing"
    grouping: str = "source"                     # "theme": each source's own mean was set aside before the layout (Group by theme)


class RegionContour(Out):
    region: int                                  # the region this outline belongs to (an id in `regions`)
    density: int                                 # 0 = the region's edge, higher = nearer its density peak
    closed: bool
    points: list[list[float]]                    # [x, y] in the 2D layout's coordinates


class RegionLevel(Out):
    level: str                                   # "coarse" (zoomed out) | "fine" (zoomed in)
    threshold: float
    sigma: float
    contours: list[RegionContour]


class RegionExample(Out):
    chunk_id: str
    source_id: str
    text: str
    pagerank: Optional[float] = None             # the central passage's PageRank (graph.py); absent without a graph


class RegionSource(Out):
    source_id: str
    title: str
    count: int


class RegionItem(Out):
    id: int
    level: str
    parent: Optional[int] = None                 # a fine region's coarse region
    size: int
    share: float
    label: str                                   # "machines · bodies · repair"; empty when no word stands out
    words: list[str]
    center2: list[float]                         # mean of the members in the 2D layout
    center3: list[float]                         # mean of the members in the 3D similarity layout
    peak: list[float]
    example: RegionExample                       # the central passage: the member with the highest PageRank
    sources: list[RegionSource]


class RegionGrid(Out):
    size: int
    x0: float
    y0: float
    cell: float


class RegionsOut(Out):
    db_id: str
    chunk_count: int
    grouping: str = "source"                     # "source" | "theme": the arrangement these regions belong to (region ids are per arrangement)
    status: str                                  # ready | computing | failed | unavailable
    job_id: Optional[str] = None                 # the running layout job, while status is "computing"
    grid: Optional[RegionGrid] = None
    levels: list[RegionLevel]
    regions: list[RegionItem]
    point_region: list[int]                      # per passage, in map order: fine region id or -1
    point_region_coarse: list[int]               # the same for the coarse level
    points2d: list[float]                        # the 2D layout, flat [x0, y0, x1, y1, ...] in map order (contours share it)


# ----------------------------------------------------------------------------------------------- responses: observe
class QueryResult(Out):
    rank: int
    score: float
    chunk_id: str
    source_id: str
    source_title: str
    authors: list[str]
    page_start: Optional[int] = None
    page_end: Optional[int] = None
    seq: int
    global_seq: int
    position: float
    section_label: Optional[str] = None
    text: str
    axis_value: Optional[float] = None
    anchor_similarity: Optional[float] = None
    term_scores: Optional[list[float]] = None
    bridge: Optional[dict[str, Any]] = None      # bridge queries only: {regions: [a, b], shares: [share a, share b]}


class SourceResultStat(Out):
    source_id: str
    source_title: str
    chunk_count: int
    result_count: int
    has_results: bool
    sections: list[dict[str, Any]] = []


class QueryOut(Out):
    query_id: str
    db_id: str
    display: str
    query: dict[str, Any]
    model: str
    top_n: int
    per_source: bool
    diversify: bool = False
    results: list[QueryResult]
    axis: Optional[dict[str, Any]] = None
    all_scores: Optional[list[float]] = None
    filters: Optional[dict[str, Any]] = None
    score_min: float
    score_max: float
    score_p05: float
    score_p95: float
    sources: list[SourceResultStat]


class FacetValue(Out):
    value: str
    label: str
    role: str
    sources: int
    passages: int
    source_ids: list[str]


class FacetField(Out):
    key: str
    label: str
    kind: str
    multi: bool
    set_count: int
    values: list[FacetValue]


class FacetSource(Out):
    id: str
    title: str
    authors: list[str]
    tags: list[str]
    metadata: dict[str, str]
    chunk_count: int


class FacetsOut(Out):
    db_id: str
    source_count: int
    passage_count: int
    sources: list[FacetSource]
    fields: list[FacetField]


class KeywordItem(Out):
    word: str                                    # the most common form ("machine" counts "machines" too)
    count: int                                   # occurrences in the selection
    rest_count: int                              # occurrences in the rest of the database
    passages: int                                # passages of the selection that use it
    score: float                                 # weighted log-odds z-score, higher is more distinctive


class KeywordCount(Out):
    passages: int
    words: int


class KeywordSelection(KeywordCount):
    kind: str                                    # region | filters | group | chunks


class KeywordsOut(Out):
    db_id: str
    method: str                                  # weighted_log_odds
    selection: KeywordSelection
    rest: KeywordCount
    words: list[KeywordItem]


class CompareOut(Out):
    cells: list[dict[str, Any]]
    overlap: dict[str, Any]


class GroupMember(QueryResult):
    excluded: bool


class Group(Out):
    id: str
    name: str
    description: str
    db_id: str
    query: dict[str, Any]
    query_text: str
    model: str
    top_n: int
    per_source: bool
    created_at: str
    deleted_at: Optional[str] = None
    member_count: int
    excluded_count: int
    members: Optional[list[GroupMember]] = None


class GroupOne(Out):
    group: Group


class GroupList(Out):
    groups: list[Group]


class LexiconOut(Out):
    group_id: str
    lexicon: dict[str, list[dict[str, Any]]]


# ----------------------------------------------------------------------------------------------- responses: compose
class FormatBlock(Out):
    font: Optional[str] = None
    size: Optional[float] = None
    leading: Optional[float] = None
    tracking: Optional[float] = None
    align: Optional[str] = None
    color: Optional[Any] = None
    effects: Optional[dict[str, Any]] = None
    paper: Optional[dict[str, Any]] = None


class FormatRun(Out):
    start: int
    end: int
    bold: Optional[bool] = None
    italic: Optional[bool] = None
    underline: Optional[bool] = None
    strike: Optional[bool] = None
    color: Optional[Any] = None
    highlight: Optional[Any] = None
    case: Optional[str] = None
    size_step: Optional[int] = None
    size_mult: Optional[float] = None
    font: Optional[str] = None


class Format(Out):
    block: FormatBlock
    runs: list[FormatRun]


class EditableText(Out):
    id: str
    title: str
    authors: list[str]
    tags: list[str]
    metadata: dict[str, str]
    sha256: str
    page_breaks: list[int]
    origin_path: Optional[str] = None
    created_at: str
    deleted_at: Optional[str] = None
    length: int
    original_text: Optional[str] = None
    variant_count: Optional[int] = None
    variants: Optional[list[dict[str, Any]]] = None
    pages: Optional[list[dict[str, Any]]] = None


class TextOne(Out):
    text: EditableText


class TextList(Out):
    texts: list[EditableText]


class Token(Out):
    occurrence_id: int
    char_start: int
    char_end: int
    text: str
    pos: Optional[str] = None
    is_word: bool
    pos_override: Optional[bool] = None
    auto_pos: Optional[str] = None
    lemma: Optional[str] = None


class Variant(Out):
    id: str
    text_id: str
    parent_variant_id: Optional[str] = None
    name: str
    group_id: Optional[str] = None
    revision: int
    mark_theme: MarkTheme
    passage_theme: PassageTheme
    created_at: str
    updated_at: str
    deleted_at: Optional[str] = None
    change_count: int
    group_name: Optional[str] = None
    current_text: Optional[str] = None
    page_breaks: Optional[list[int]] = None
    pages: Optional[list[dict[str, Any]]] = None
    marks: Optional[list[dict[str, Any]]] = None
    can_undo: Optional[bool] = None
    can_redo: Optional[bool] = None
    tokens: Optional[list[Token]] = None
    format: Optional[Format] = None
    pos_overrides: Optional[list[dict[str, Any]]] = None


class VariantOne(Out):
    variant: Variant


class TagOut(Out):
    variant_id: str
    revision: int
    tokens: list[Token]


class VariantChange(Out):
    id: str
    variant_id: str
    revision: int
    kind: str
    char_start: Optional[int] = None
    char_end: Optional[int] = None
    before: str
    after: str
    pos: Optional[str] = None
    group_id: Optional[str] = None
    chunk_id: Optional[str] = None
    chunk_char_start: Optional[int] = None
    chunk_char_end: Optional[int] = None
    rank: Optional[int] = None
    score: Optional[float] = None
    undoes: Optional[str] = None
    created_at: str
    undone: Optional[bool] = None


class ChangeOut(Out):
    variant: Variant
    revision: int
    change: dict[str, Any]
    candidate: Optional[dict[str, Any]] = None
    source_chunk: Optional[dict[str, Any]] = None


class ChangesOut(Out):
    variant_id: str
    changes: list[VariantChange]


# ----------------------------------------------------------------------------------------------- responses: projects / trash
class ProjectItem(Out):
    item_kind: str
    item_id: str
    added_at: str
    name: Optional[str] = None
    trashed: bool
    missing: bool


class Project(Out):
    id: str
    name: str
    description: str
    tags: list[str]
    created_at: str
    deleted_at: Optional[str] = None
    items: list[ProjectItem]


class ProjectOne(Out):
    project: Project


class ProjectList(Out):
    projects: list[Project]


class TrashItem(Out):
    kind: str
    id: str
    name: Optional[str] = None
    deleted_at: str


class TrashList(Out):
    items: list[TrashItem]


class DeleteOut(Out):
    kind: str
    id: str
    deleted: bool


class BulkItemError(Out):
    code: str
    message: str


class BulkItemResult(Out):
    kind: str
    id: str
    ok: bool
    already: bool
    error: Optional[BulkItemError] = None


class TrashBulkOut(Out):
    action: str
    results: list[BulkItemResult]
    done: int
    already: int
    failed: int


class ProjectBulkOut(Out):
    project_id: str
    results: list[BulkItemResult]
    done: int
    already: int
    failed: int


class RestoreOut(Out):
    kind: str
    id: str
    restored: bool


# ----------------------------------------------------------------------------------------------- responses: zines
class Zine(Out):
    id: str
    title: str
    description: str
    format: str
    page_size: str
    revision: int
    created_at: str
    updated_at: str
    deleted_at: Optional[str] = None
    custom_mm: Optional[dict[str, Any]] = None
    theme: dict[str, Any]
    page_count: int
    export_count: int
    template_version: str
    finished_size_mm: Optional[dict[str, float]] = None
    pages: Optional[list[dict[str, Any]]] = None
    references: Optional[list[dict[str, Any]]] = None
    version: Optional[int] = None
    background: Optional[dict[str, Any]] = None
    guides: Optional[dict[str, Any]] = None
    riso: Optional[dict[str, Any]] = None
    riso_report: Optional[dict[str, Any]] = None


class ZineOne(Out):
    zine: Zine


class ZineList(Out):
    zines: list[Zine]


class ZineAssetOut(Out):
    asset: dict[str, Any]


class ZineExport(Out):
    id: str
    zine_id: str
    revision: int
    kind: str
    paper: Optional[str] = None
    path: str
    sha256: str
    created_at: str


class ZineExportList(Out):
    exports: list[ZineExport]


# ----------------------------------------------------------------------------------------------- tags (S2.1)
class CreateTagIn(In):
    name: Optional[Str] = None
    color: Optional[J(nullable({"type": "string", "pattern": "^#[0-9a-fA-F]{6}$"}))] = None


class PatchTagIn(CreateTagIn):
    pass


class TagInfo(Out):
    name: str
    color: Optional[str] = None
    created_at: str
    counts: dict[str, int]
    total: int


class TagList(Out):
    tags: list[TagInfo]


class TagOne(Out):
    tag: TagInfo


class TagItemRef(Out):
    kind: str
    id: str


class TagPatchOut(Out):
    tag: TagInfo
    merged: bool
    affected: list[TagItemRef]


class TagDeleteOut(Out):
    name: str
    color: Optional[str] = None
    deleted: bool
    affected: list[TagItemRef]
    affected_ids: list[str]


class TagRestoreOut(Out):
    tag: TagInfo
    restored: list[TagItemRef]
    restored_ids: list[str]
    merged: bool


# ----------------------------------------------------------------------------------------------- format layer (S2.2)
class FormatIn(In):
    expected_revision: Optional[Int] = None
    revision: Optional[Int] = None
    block: Optional[J({"type": "object", "properties": {
        "font": nullable({"type": "string", "enum": ["serif", "sans", "display", "mono"]}),
        "size": nullable({"type": "number"}), "leading": nullable({"type": "number"}), "tracking": nullable({"type": "number"}),
        "align": nullable({"type": "string", "enum": ["left", "center", "right", "justify"]}),
        "color": {"description": "#RRGGBB, {ink, tint} or null", "anyOf": [{"type": "string"}, {"type": "object"}, {"type": "null"}]},
        "effects": nullable({"type": "object", "properties": {"preset": nullable({"type": "string"}),
                                                              "marks": {"type": "object"}, "passages": {"type": "object"},
                                                              "text": {"type": "object"}}}),
        "paper": nullable({"type": "object", "properties": {
            "size": {"type": "string", "enum": ["a3", "a4", "a5", "a6", "b5", "letter", "legal", "tabloid"]},
            "orientation": {"type": "string", "enum": ["portrait", "landscape"]}}, "required": ["size"]})}})] = None
    runs_set: Optional[J({"type": "array", "items": {"type": "object", "required": ["start", "end"], "additionalProperties": True,
                                                       "description": "{start, end, bold?, italic?, underline?, strike?, color?, highlight?, case?, size_step?, font?}; false/null/0 removes the attribute over the range"}})] = None
    runs_clear: Optional[J({"type": "array", "items": {"type": "object", "required": ["start", "end"],
                                                         "properties": {"start": {"type": "integer"}, "end": {"type": "integer"},
                                                                        "attrs": {"type": "array", "items": {"type": "string"}}}}})] = None


class RevertIn(In):
    expected_revision: Optional[Int] = None
    revision: Optional[Int] = None


class PosOverrideIn(In):
    token_start: Optional[Int] = None
    pos: Optional[J(nullable({"type": "string", "enum": ["ADJ", "ADP", "ADV", "AUX", "CCONJ", "DET", "INTJ", "NOUN", "NUM", "PART", "PRON", "PROPN", "SCONJ", "VERB"]}))] = None
    expected_revision: Optional[Int] = None
    revision: Optional[Int] = None


# ----------------------------------------------------------------------------------------------- search, recents, trash (S2.5)
class SearchSnippet(Out):
    text: str
    match_start: int
    match_end: int


class SearchResult(Out):
    kind: str
    id: str
    title: str
    subtitle: Optional[str] = None
    matched: list[str]
    score: int
    snippet: Optional[SearchSnippet] = None
    parent: Optional[dict[str, str]] = None


class SearchPassage(Out):
    db_id: str
    db_title: str
    chunk_id: str
    source_id: str
    source_title: str
    score: float
    page_start: Optional[int] = None
    page_end: Optional[int] = None
    model: str
    text: str


class SearchOut(Out):
    q: str
    results: list[SearchResult]
    total: Optional[int] = None
    passages: list[SearchPassage]
    semantic: dict[str, Any]


class RecentIn(In):
    kind: Optional[J({"type": "string", "enum": ["source", "collection", "db", "group", "text", "variant", "zine", "project"]})] = None
    id: Optional[Str] = None


class Recent(Out):
    kind: str
    id: str
    name: str
    opened_at: str
    parent: Optional[dict[str, str]] = None


class RecentOne(Out):
    recent: Recent


class RecentList(Out):
    recents: list[Recent]


class RecentsCleared(Out):
    cleared: int


class PurgeOut(Out):
    kind: str
    id: str
    purged: bool


class TrashBlocker(Out):
    kind: str
    id: str


class TrashEmptyOut(Out):
    purged: list[dict[str, Any]]
    skipped: list[dict[str, Any]]


class Layout(Out):
    id: str
    description: str
    frames: list[dict[str, Any]]
    params: list[str]


class LayoutsOut(Out):
    page: dict[str, float]
    layouts: list[Layout]
    model: str


# ----------------------------------------------------------------------------------------------- imposition (S2.4 / S2.4b)
class ImposeIn(In):
    pages_pdf_path: Optional[Str] = None
    format: Optional[J({"type": "string", "enum": ["mini8", "two_sheet16", "reader"]})] = None
    paper: Optional[J({"anyOf": [{"type": "string", "enum": ["A4", "Letter", "A3", "Tabloid"]},
                                  {"type": "object", "properties": {"w_mm": {"type": "number"}, "h_mm": {"type": "number"}}}]})] = None
    finished: Optional[J({"type": "object", "properties": {"w_mm": {"type": "number"}, "h_mm": {"type": "number"}}})] = None
    marks: Optional[Bool] = None
    separations: Optional[J({"type": "array", "items": {"type": "object", "required": ["ink", "pages_pdf_path"],
                                                          "properties": {"ink": {"type": "string"}, "pages_pdf_path": {"type": "string"}}}})] = None
    per_ink_files: Optional[Bool] = None
    output_path: Optional[Str] = None
    output_dir: Optional[Str] = None
    overwrite: Optional[Bool] = None


class ImposeOut(Out):
    export: ZineExport
    exports: list[ZineExport]
    format: str
    pages: int
    sheets: int
    plates: int
    output_pages: int
    marks: bool


class RisoInk(Out):
    id: str
    name: str
    hex: str
    approx: bool


class RisoInksOut(Out):
    inks: list[RisoInk]
    max_inks: int
    default_paper: str


# ----------------------------------------------------------------------------------------------- data folder
class DataInfo(Out):
    path: str
    exists: bool
    schema_version: int
    latest_schema_version: int
    size_bytes: int
    file_count: int
    backup_version: int


class BackupIn(In):
    path: Str
    overwrite: Optional[Bool] = None


class BackupOut(Out):
    path: str
    size_bytes: int
    file_count: int
    schema_version: int
    created_at: str


class RestoreBackupIn(In):
    path: Str
    confirm: Optional[Bool] = None
    dry_run: Optional[Bool] = None


class RestoreBackupOut(Out):
    backup_path: str
    backup_version: int
    schema_version: int
    created_at: Optional[str] = None
    file_count: int
    total_bytes: int
    needs_migration: bool
    restored: bool
    previous_path: Optional[str] = None
    path: Optional[str] = None


class NoticeComponent(Out):
    name: str
    version: str
    license: str
    ecosystem: str
    url: str
    text_id: Optional[str] = None


class NoticesOut(Out):
    available: bool
    product: Optional[str] = None
    build_id: Optional[str] = None
    generated_at: Optional[str] = None
    components: list[NoticeComponent]


class NoticeTextOut(Out):
    id: str
    text: str


# ----------------------------------------------------------------------------------------------- project archives
class ArchiveCounts(Out):
    sources: int
    collections: int
    databases: int
    groups: int
    texts: int
    zines: int
    images: int


class ArchiveStaleItem(Out):
    """A project item that is in the Trash or gone: named, so the export dialog can offer to remove it."""
    kind: str
    id: str
    name: str


class ArchiveExportPlanOut(Out):
    project_id: str
    name: str
    counts: ArchiveCounts
    book_files: int
    book_file_bytes: int
    passages: int
    theme_words: bool
    theme_words_databases: int
    theme_words_bytes: int
    theme_words_reason: Optional[str] = None
    warnings: list[str]
    stale_items: list[ArchiveStaleItem] = []


class ArchiveExportIn(In):
    project_id: Str
    path: Str
    include_book_files: Optional[Bool] = None
    include_theme_words: Optional[Bool] = None


class ArchiveInspectIn(In):
    path: Str


class ArchiveImportIn(In):
    path: Str


class ArchivePreviewProject(Out):
    name: str
    description: str
    final_name: str
    renamed: bool
    already_imported: bool


class ArchivePreviewCount(Out):
    add: int
    reuse: int
    rename: int
    missing_file: int


class ArchivePreviewItem(Out):
    kind: str
    name: str
    action: str
    new_name: Optional[str] = None
    note: Optional[str] = None


class ArchivePreviewTags(Out):
    add: list[str]
    existing: int


class ArchivePreviewModel(Out):
    model: str
    databases: list[str]
    status: str
    message: Optional[str] = None


class ArchivePreviewOut(Out):
    path: str
    size_bytes: int
    format_version: int
    app_version: Optional[str] = None
    created_at: Optional[str] = None
    include_book_files: bool
    project: ArchivePreviewProject
    counts: dict[str, ArchivePreviewCount]
    items: list[ArchivePreviewItem]
    tags: ArchivePreviewTags
    book_file_bytes: int
    passages: int
    theme_words: int
    theme_words_bytes: int
    models: list[ArchivePreviewModel]
    warnings: list[str]
# ----------------------------------------------------------------------------------------------- passage preview (2B)
Exclusions = J(nullable({"type": "object", "additionalProperties": True}))


class PassagePreviewIn(In):
    chunking: Optional[Obj] = None
    model: Optional[Str] = None
    exclusions: Optional[Exclusions] = None


class SaveExclusionsIn(In):
    exclusions: Optional[Exclusions] = None


class RefreshPassagesIn(In):
    source_ids: Optional[StrList] = None


class PassageCause(Out):
    kind: str
    reason: str
    start: int
    end: int
    code: Optional[str] = None
    scope: Optional[str] = None
    label: Optional[str] = None


class PassageItem(Out):
    """A card (`kind` passage) or a gap where text is left out (`kind` gap)."""
    kind: str
    start: int
    end: int
    words: int
    n: Optional[int] = None
    text: Optional[str] = None
    section: Optional[int] = None
    flags: Optional[list[str]] = None
    notes: Optional[list[str]] = None
    split: Optional[bool] = None
    excerpt: Optional[str] = None
    causes: Optional[list[PassageCause]] = None


class PassageSuggestion(Out):
    code: str
    reason: str


class PassageSection(Out):
    index: int
    label: str
    kind: str
    start: int
    end: int
    words: int
    paragraphs: int
    passages: int
    state: str
    suggested: Optional[PassageSuggestion] = None
    put_back: bool


class PassageMarker(Out):
    offset: int
    excerpt: str


class PassageMarkers(Out):
    start: Optional[PassageMarker] = None
    end: Optional[PassageMarker] = None


class PassagePreviewOut(Out):
    source_id: str
    title: str
    format: str
    chunking: dict[str, Any]
    total_words: int
    passage_count: int
    passage_words: int
    left_out_words: int
    flagged: int
    items: list[PassageItem]
    truncated: bool
    outline: list[PassageSection]
    markers: PassageMarkers
    exclusions: dict[str, Any]
    stale: list[dict[str, Any]]
    changed: bool
    text_length: int


class SaveExclusionsOut(Out):
    source_id: str
    exclusions: dict[str, Any]
    stale: list[dict[str, Any]]
    has_exclusions: bool
    databases: list[dict[str, str]]


class PassageChange(Out):
    source_id: str
    title: str
    kept: int
    added: int
    removed: int
    blocked_by_groups: list[str]
    error: Optional[dict[str, Any]] = None


class PassageChangesOut(Out):
    db_id: str
    up_to_date: bool
    sources: list[PassageChange]
# ----------------------------------------------------------------------------------------------- language tools (compose)
class ChooseIn(In):
    expected_revision: Optional[Int] = None
    char_start: Optional[Int] = None
    char_end: Optional[Int] = None
    group_id: Optional[Str] = None
    form: Optional[Str] = None
    via: Optional[J({"type": "string", "enum": ["list", "forms"]})] = None


class StructureIn(In):
    char_start: Optional[Int] = None
    char_end: Optional[Int] = None
    group_id: Optional[Str] = None


class WordForm(Out):
    form: str
    tags: list[str]
    label: str
    made_by: str                       # "dictionary", "rules" (made by suffix rules: can be wrong) or "text" (as written)
    in_sources: Optional[bool] = None  # null when no group is chosen
    passages: int
    rank: Optional[int] = None
    current: bool
    original: bool


class LemmaForm(Out):
    form: str
    pos: str
    count: int


class WordRole(Out):
    dep: str
    label: str
    text: str
    head: Optional[str] = None


class LanguageOut(Out):
    variant_id: str
    revision: int
    char_start: int
    char_end: int
    word: str
    original: Optional[str] = None
    pos: str
    pos_name: str
    tag: str
    detail: Optional[str] = None
    lemma: Optional[str] = None
    morph: StrMap
    line: str
    role: Optional[WordRole] = None
    forms: list[WordForm]
    lemma_forms: list[LemmaForm]
    group_id: Optional[str] = None
    generated: bool
    cycle_forms: Optional[StrList] = None


class CandidateItem(Out):
    form: str
    lemma: str
    pos: str
    rank: Optional[int] = None
    score: Optional[float] = None
    count: int
    in_sources: bool
    generated: bool
    form_match: bool
    current: bool
    fit: Optional[float] = None


class CandidateListOut(Out):
    variant_id: str
    revision: int
    pos: str
    original: str
    word: str
    group_id: str
    ranking: str
    keep_form: bool
    query: str
    total: int
    offset: int
    steer: Optional[dict[str, Any]] = None
    items: list[CandidateItem]


class StructureWord(Out):
    text: str
    pos: str


class StructureMatch(Out):
    chunk_id: str
    char_start: int
    char_end: int
    score: float
    exact: bool
    rank: Optional[int] = None
    pattern: StrList


class StructureOut(Out):
    variant_id: str
    revision: int
    char_start: int
    char_end: int
    pattern: list[StructureWord]
    group_id: Optional[str] = None
    needs_group: bool
    matches: list[StructureMatch]
    checked: int


# ----------------------------------------------------------------------------------------------- saved labels (3B)
class LabelSeedIn(In):
    field: Optional[Str] = None
    value: Optional[Str] = None
    others_as_counter: Optional[Bool] = None


class CreateLabelIn(In):
    name: Optional[Str] = None
    description: Optional[Str] = None
    like: Optional[StrList] = None
    unlike: Optional[StrList] = None
    seed: Optional[J(nullable({"type": "object", "additionalProperties": True}))] = None


class PatchLabelIn(In):
    name: Optional[Str] = None
    description: Optional[Str] = None
    like: Optional[StrList] = None
    unlike: Optional[StrList] = None
    seed: Optional[J(nullable({"type": "object", "additionalProperties": True}))] = None


class LabelSeed(Out):
    field: str
    field_label: Optional[str] = None
    value: str
    label: Optional[str] = None
    others_as_counter: bool
    like_source_count: int
    unlike_source_count: int


class SavedLabel(Out):
    id: str
    db_id: str
    name: str
    description: str
    like_count: int
    unlike_count: int
    seed: Optional[LabelSeed] = None
    created_at: str
    updated_at: str
    like: Optional[list[str]] = None
    unlike: Optional[list[str]] = None


class LabelOne(Out):
    label: SavedLabel


class LabelList(Out):
    labels: list[SavedLabel]


class LabelCounts(Out):
    like: int
    unlike: int
    seed_like_passages: int
    seed_unlike_passages: int
    gone: int
    licence: int
    used_like: int
    used_unlike: int


class LabelConfidence(Out):
    level: J({"type": "string", "enum": ["few", "some", "many", "book"]})
    notes: list[str]


class LabelPassage(Out):
    chunk_id: str
    source_id: str
    source_title: str
    text: str
    score: float
    percentile: float


class LabelScoresOut(Out):
    label_id: str
    db_id: str
    model: str
    passage_count: int
    scored_count: int
    counts: LabelCounts
    confidence: LabelConfidence
    percentile: J({"type": "array", "items": nullable({"type": "number"})})
    top: list[LabelPassage]
    bottom: list[LabelPassage]
