"""OpenAPI models for the theme-words routes (R11 package 3A). Same conventions as schemas.py: lenient request models with a
precise JSON schema, response models that only describe what the handlers return."""
from __future__ import annotations

from typing import Any, Optional

from .schemas import In, J, Out, Bool, Int, ObjList, Str

ThemeSpecSchema = {"type": "object", "additionalProperties": True,
                   "description": "{phrases?: string[], search?: {text, top?}, passage_ids?: string[], contrast?: {mode: 'default'|'phrases'|'library'|'none', phrases?: string[]}}. "
                                  "At least one of phrases, search and passage_ids. The anchor is the phrases (embedded as search queries) and/or the centre of "
                                  "the library's top passages for the search; the contrast is subtracted (default: plain everyday writing)."}


class ThemeVocabularyOut(Out):
    db_id: str
    status: str                  # none | building | ready | stale | failed
    words: int
    bytes: int
    built_at: Optional[str] = None
    seconds: Optional[float] = None
    model: str
    estimated_words: int
    estimated_seconds: int
    passages: int
    job: Optional[dict[str, Any]] = None
    error: Optional[dict[str, Any]] = None


class ThemeJobOut(Out):
    job: dict[str, Any]


class ThemeIn(In):
    name: Optional[Str] = None
    spec: Optional[J(ThemeSpecSchema)] = None


class ThemeItem(Out):
    id: str
    db_id: str
    name: str
    spec: dict[str, Any]
    created_at: str
    updated_at: str


class ThemeOne(Out):
    theme: ThemeItem


class ThemeList(Out):
    themes: list[ThemeItem]


class ThemeDeleted(Out):
    id: str
    deleted: bool


class ThemeWordsIn(In):
    theme: Optional[J(ThemeSpecSchema)] = None
    theme_id: Optional[Str] = None
    source_id: Optional[Str] = None
    limit: Optional[Int] = None
    include_once: Optional[Bool] = None
    hide_names: Optional[Bool] = None
    stability: Optional[Bool] = None


class ThemeWordItem(Out):
    word: str
    uses: int
    passages: int
    percentile: float
    score: float
    name: bool
    once: bool
    steady: Optional[bool] = None
    context: Optional[float] = None
    rest_uses: Optional[int] = None


class ThemeWordList(Out):
    available: bool
    words: list[ThemeWordItem]
    reason: Optional[str] = None
    selection: Optional[dict[str, Any]] = None


class ThemeTopPassage(Out):
    rank: int
    chunk_id: str
    source_id: str
    source_title: str
    seq: int
    score: float
    text: str


class ThemeWordsOut(Out):
    db_id: str
    theme_id: Optional[str] = None
    theme: dict[str, Any]
    scope: dict[str, Any]
    vocabulary: dict[str, Any]
    licence: dict[str, Any]
    settings: dict[str, Any]
    lists: dict[str, ThemeWordList]
    top_passages: list[ThemeTopPassage]
    weak: Optional[dict[str, Any]] = None
    stability: Optional[dict[str, Any]] = None
    best_in_book: Optional[ThemeWordList] = None


class ThemeWordPassagesIn(In):
    theme: Optional[J(ThemeSpecSchema)] = None
    theme_id: Optional[Str] = None
    word: Optional[Str] = None
    source_id: Optional[Str] = None
    limit: Optional[Int] = None


class ThemeWordPassagesOut(Out):
    db_id: str
    word: str
    total: int
    uses: int
    name: bool
    passages: ObjList


class ThemeWordBooksIn(In):
    theme: Optional[J(ThemeSpecSchema)] = None
    theme_id: Optional[Str] = None
    word: Optional[Str] = None
    min_passages: Optional[Int] = None


class ThemeWordBooksOut(Out):
    db_id: str
    word: str
    name: bool
    books: ObjList
    skipped_books: int
    min_passages: int
    noise: float
    spread: float


class ThemeLeaveOneOutIn(In):
    theme: Optional[J(ThemeSpecSchema)] = None
    theme_id: Optional[Str] = None
    chunk_id: Optional[Str] = None


class ThemeLeaveOneOutOut(Out):
    db_id: str
    chunk_id: str
    source_id: str
    source_title: str
    text: str
    base: float
    percentile: float
    noise: dict[str, Any]
    words: ObjList


class ThemeAxisWordsIn(In):
    negative: Optional[Str] = None
    positive: Optional[Str] = None
    source_id: Optional[Str] = None
    bins: Optional[Int] = None
    per_bin: Optional[Int] = None
    include_once: Optional[Bool] = None
    hide_names: Optional[Bool] = None


class ThemeAxisWordsOut(Out):
    db_id: str
    negative: str
    positive: str
    lo: float
    hi: float
    bins: int
    per_bin: int
    scope: dict[str, Any]
    words: ObjList
