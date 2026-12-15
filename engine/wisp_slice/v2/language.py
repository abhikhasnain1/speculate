"""Language tools for Compose: the language line, a word's role, all its forms, "keep the form", the ranked candidate
list, choosing a form or a candidate, and highlight-by-structure.

Everything here goes through the variant machinery in `compose.py` (`_state`, `_persist`, `_response`, the change log
replay): a chosen form or word is an ordinary `swap` or `cycle` change, so undo/redo, word states, text effects, the
a/an fix, the change count and the zines that place the poem behave exactly as they do for a click.

Where a form comes from:
  * a form found in the group's passages carries the passage it was found in (the same provenance a click gives);
  * a form that is not in the passages (an inflection LemmInflect or its rules made) carries none: the change has no
    chunk, which is how "not in your sources" is told apart later. LemmInflect's dictionary forms come first
    (see/saw/seen); invented words get rule-made forms, which can be wrong (grok/groked). Both are marked.

Ranking functions are looked up in `RANKERS`: "source" is here, "theme" (3C, `steering.py`) adds itself.
"""
from __future__ import annotations

import threading
from collections import OrderedDict
from typing import Any, Callable

from .grammar import article_fix
from .text_ops import replay, tokenize
from .util import err, loads, reject_unknown, sha256_text

try:  # the library is optional at import time so a missing wheel degrades to "no other forms", never a crash
    from lemminflect import getAllInflections, getAllInflectionsOOV, getAllLemmas, getAllLemmasOOV
except Exception:  # pragma: no cover - exercised only in a broken install
    getAllInflections = getAllInflectionsOOV = getAllLemmas = getAllLemmasOOV = None

INFLECTABLE = {"NOUN", "VERB", "AUX", "ADJ", "ADV"}
LEXICAL = INFLECTABLE | {"PROPN"}
MAX_STRUCTURE_WORDS = 60
MAX_STRUCTURE_MATCHES = 200

POS_NAMES = {
    "NOUN": "noun", "VERB": "verb", "ADJ": "adjective", "ADV": "adverb", "PROPN": "proper noun", "ADP": "preposition",
    "AUX": "helper verb", "CCONJ": "conjunction", "DET": "determiner", "INTJ": "interjection", "NUM": "number",
    "PART": "particle", "PRON": "pronoun", "SCONJ": "subordinator", "X": "word",
}
# The order forms are listed in, and what each tag is called.
TAG_ORDER = ["VB", "VBP", "VBZ", "VBD", "VBN", "VBG", "NN", "NNS", "JJ", "JJR", "JJS", "RB", "RBR", "RBS"]
TAG_LABELS = {
    "VB": "base form", "VBP": "present tense", "VBZ": "he/she/it form (-s)", "VBD": "past tense", "VBN": "past participle",
    "VBG": "-ing form", "NN": "singular", "NNS": "plural", "JJ": "plain", "JJR": "comparative", "JJS": "superlative",
    "RB": "plain", "RBR": "comparative", "RBS": "superlative",
}
# What the language line says about the word's own form. Plain forms say nothing extra.
TAG_DETAIL = {
    "VB": "base form", "VBP": "present tense", "VBZ": "present tense, third person", "VBD": "past tense",
    "VBN": "past participle", "VBG": "-ing form", "MD": "modal", "NN": "singular", "NNS": "plural",
    "NNP": "singular", "NNPS": "plural", "JJR": "comparative", "JJS": "superlative", "RBR": "comparative",
    "RBS": "superlative",
}

# dependency label -> (short label, sentence with {h} for the word it hangs on)
ROLES: dict[str, tuple[str, str]] = {
    "nsubj": ("subject", "the subject of “{h}”"),
    "nsubjpass": ("subject", "the subject of “{h}”, which receives the action"),
    "csubj": ("subject", "a clause that is the subject of “{h}”"),
    "csubjpass": ("subject", "a clause that is the subject of “{h}”"),
    "dobj": ("object", "the object of “{h}”"),
    "obj": ("object", "the object of “{h}”"),
    "iobj": ("object", "the indirect object of “{h}”"),
    "dative": ("object", "the indirect object of “{h}”"),
    "pobj": ("object", "the object of “{h}”"),
    "amod": ("describing", "describes “{h}”"),
    "acomp": ("describing", "describes the subject, after “{h}”"),
    "attr": ("describing", "says what the subject is, after “{h}”"),
    "oprd": ("describing", "describes the object of “{h}”"),
    "advmod": ("describing", "tells how, when or where for “{h}”"),
    "npadvmod": ("describing", "tells how, when or where for “{h}”"),
    "obl": ("adds detail", "adds detail to “{h}”"),
    "nmod": ("adds detail", "adds detail to “{h}”"),
    "compound": ("part of a name", "forms one phrase with “{h}”"),
    "det": ("pointing out", "points out “{h}”"),
    "poss": ("owner", "shows who owns “{h}”"),
    "nummod": ("number", "gives the number of “{h}”"),
    "prep": ("link", "links “{h}” to what follows"),
    "agent": ("doer", "names who does the action of “{h}”"),
    "cc": ("joining", "joins “{h}” to the next word"),
    "conj": ("joined", "is joined with “{h}”"),
    "aux": ("helper", "a helper verb for “{h}”"),
    "auxpass": ("helper", "a helper verb for “{h}”"),
    "neg": ("negation", "turns “{h}” negative"),
    "prt": ("part of the verb", "completes the verb “{h}”"),
    "xcomp": ("completing", "completes “{h}”"),
    "ccomp": ("completing", "completes “{h}” with a clause"),
    "advcl": ("clause", "starts a clause that adds to “{h}”"),
    "relcl": ("clause", "starts a clause about “{h}”"),
    "acl": ("clause", "starts a clause about “{h}”"),
    "appos": ("renaming", "renames “{h}”"),
    "mark": ("introducing", "introduces the clause of “{h}”"),
    "intj": ("interjection", "an interjection"),
    "case": ("link", "links “{h}” to what came before"),
    "expl": ("placeholder", "a placeholder subject for “{h}”"),
    "parataxis": ("aside", "stands beside “{h}”"),
    "dep": ("related", "is related to “{h}”"),
}


# ------------------------------------------------------------------------------------------------- forms
def mirror_case(form: str, reference: str) -> str:
    """`form` written the way `reference` is: Title case after a capital, upper case after capitals."""
    if len(reference) > 1 and reference.isupper():
        return form.upper()
    if reference[:1].isupper() and form[:1].islower():
        return form[:1].upper() + form[1:]
    return form


def inflections(lemma: str, pos: str) -> list[dict]:
    """Every inflection of `lemma` for `pos`, one entry per distinct surface form, in reading order.

    Each entry: {form, tags, label, source}. `source` is "dictionary" (LemmInflect's lexicon: irregulars such as
    see/saw/seen) or "rules" (made by suffix rules for a word the dictionary does not know; can be wrong).
    """
    if pos not in INFLECTABLE or not lemma or getAllInflections is None:
        return []
    table: dict[str, tuple[str, ...]] = {}
    source = "dictionary"
    try:
        table = getAllInflections(lemma, upos=pos) or {}
        if not table:
            # Suffix rules are only for words the dictionary does not know at all. A word it knows as something else
            # ("dearer", the comparative of dear, tagged as a verb) is not a lemma of this kind: rules would make
            # "dearered".
            if getAllLemmas(lemma):
                return []
            source = "rules"
            table = getAllInflectionsOOV(lemma, pos) or {}
    except Exception:
        return []
    table = dict(table)
    if "VBD" in table and "VBN" not in table:     # the dictionary leaves a regular participle out: it is the past tense
        table["VBN"] = table["VBD"]
    # The dictionary lists the bare word among the plurals and past forms of some words (sea, light, cut): a form other
    # than the lemma is the better one whenever there is one, so "sea" is not offered for a plural slot.
    for tag, forms in list(table.items()):
        if tag not in ("VB", "VBP", "NN", "JJ", "RB") and len(forms) > 1:
            kept = tuple(f for f in forms if f.casefold() != lemma.casefold())
            table[tag] = kept or forms
    by_form: dict[str, dict] = {}
    for tag in sorted(table, key=lambda t: TAG_ORDER.index(t) if t in TAG_ORDER else 99):
        for form in table[tag]:
            entry = by_form.setdefault(form.casefold(), {"form": form, "tags": [], "source": source})
            if tag not in entry["tags"]:
                entry["tags"].append(tag)
    out = list(by_form.values())
    for entry in out:
        labels: list[str] = []
        for tag in entry["tags"]:
            if tag == "VBP" and "VB" in entry["tags"]:      # the base form and the plain present are one word here
                continue
            label = TAG_LABELS.get(tag, tag)
            if label not in labels:
                labels.append(label)
        entry["label"] = " / ".join(labels)
    return out


def checked_lemma(word: str, lemma: str, pos: str) -> str:
    """The parser's lemma, unless the dictionary does not know it and its own rules give another.

    The parser strips suffixes by rule too, and can cut a word the dictionary does not know in the wrong place
    ("unrecommended" -> "unrecommende"); LemmInflect's rules give "unrecommend".
    """
    lemma = lemma.casefold()
    if pos not in INFLECTABLE or getAllLemmas is None or getAllLemmas(lemma) or getAllLemmas(word):
        return lemma
    try:
        other = (getAllLemmasOOV(word, pos) or {}).get(pos) or ()
    except Exception:
        return lemma
    return other[0].casefold() if other and other[0].casefold() != lemma else lemma


def tags_of(form: str, lemma: str, pos: str) -> set[str]:
    """The tags `form` can be for `lemma`: {"VBD", "VBN"} for drifted. Empty when the library does not know."""
    low = form.casefold()
    return {t for e in inflections(lemma, pos) if e["form"].casefold() == low for t in e["tags"]}


def target_tags(tag: str) -> set[str]:
    """The tags that count as the same form as `tag` (the infinitive and the present are one form)."""
    if tag in ("VB", "VBP"):
        return {"VB", "VBP"}
    return {tag}


def detail_of(pos: str, tag: str) -> str | None:
    if pos in ("VERB", "AUX", "NOUN", "PROPN", "ADJ", "ADV"):
        return TAG_DETAIL.get(tag)
    return None


# --------------------------------------------------------------------------------------------- the tools
class LanguageTools:
    """One per Compose. Holds two small caches (window parses, tagged passages) and nothing else."""

    def __init__(self, compose: Any) -> None:
        self.c = compose
        self._lock = threading.Lock()
        self._windows: OrderedDict[str, Any] = OrderedDict()
        self._passages: OrderedDict[tuple, list[dict]] = OrderedDict()

    # ---- what the tools read: a variant, or a text's Original (a text id), which has no changes yet
    def _subject(self, subject_id: str):
        """(row, state) of a variant, or of an untouched text when `subject_id` is a text id (the Original, before the
        first swap makes a variant). A text row is shaped like a variant row with no group, revision 0 and no marks."""
        if subject_id.startswith("txt_"):
            text = self.c.get_text(subject_id)
            row = {"id": subject_id, "current_text": text["original_text"], "group_id": None, "revision": 0}
            return row, replay(text["original_text"], loads(text["page_breaks"], []), [])
        row = self.c.get_variant(subject_id)
        return row, self.c._state(row)

    # ---- reading the word the panel is about
    def _slot(self, row, state, payload: dict) -> dict:
        """The word at [char_start, char_end): its text now, the original it was swapped from and its part of speech."""
        cs, ce = self.c._span(payload, len(row["current_text"]))
        if cs == ce:
            raise err("not_a_word", "Choose a word.", 422)
        mark = state.mark_at(cs, ce)
        current = state.text[cs:ce]
        if mark is not None:
            return {"cs": cs, "ce": ce, "mark": mark, "current": current, "pos": mark.pos, "original": mark.original}
        token = next((t for t in self.c.variant_tokens(row["current_text"], state)
                      if t["char_start"] == cs and t["char_end"] == ce), None)
        if token is None or not token["is_word"]:
            raise err("not_a_word", "That span is not exactly one word.", 422)
        return {"cs": cs, "ce": ce, "mark": None, "current": current, "pos": token["pos"] or "X", "original": current,
                "token": token}

    @staticmethod
    def _window(text: str, start: int, end: int, limit: int = 700) -> tuple[int, int]:
        """The stretch around a word that is parsed: its paragraph, at most `limit` characters either side."""
        lo = max(text.rfind("\n\n", 0, start), text.rfind("\r\n\r\n", 0, start))
        lo = 0 if lo == -1 else lo + 2
        hi = text.find("\n\n", end)
        hi = len(text) if hi == -1 else hi
        if start - lo > limit:
            lo = start - limit
            while lo < start and not text[lo - 1].isspace():
                lo += 1
        if hi - end > limit:
            hi = end + limit
            while hi > end and not text[hi].isspace():
                hi -= 1
        return lo, hi

    def parse_word(self, text: str, start: int, end: int) -> dict:
        """The word's tag, lemma, morphology and place in its sentence, from a parse of the text around it."""
        lo, hi = self._window(text, start, end)
        chunk = text[lo:hi]
        nlp = None
        loader = getattr(self.c.extractor, "_load", None)
        if callable(loader):
            nlp = loader()
        if nlp is None:     # a stand-in tagger without a parser: part of speech, tag and lemma only
            tagged = self.c.extractor.tag_poem(text, [{"occurrence": 0, "start": start, "end": end}])["occurrences"][0]
            return {"pos": tagged["pos"], "tag": tagged.get("tag", ""), "lemma": (tagged.get("lemma") or "").casefold(),
                    "morph": tagged.get("morph", {}), "dep": None, "head": None, "head_pos": None, "root": False}
        with self._lock:
            doc = self._windows.get(chunk)
            if doc is not None:
                self._windows.move_to_end(chunk)
        if doc is None:
            doc = nlp(chunk)
            with self._lock:
                self._windows[chunk] = doc
                while len(self._windows) > 24:
                    self._windows.popitem(last=False)
        span = doc.char_span(start - lo, end - lo, alignment_mode="expand")
        if span is None or not len(span):
            return {"pos": "X", "tag": "", "lemma": "", "morph": {}, "dep": None, "head": None, "head_pos": None, "root": False}
        root = span.root
        morph = root.morph.to_dict() if hasattr(root.morph, "to_dict") else {}
        return {"pos": str(root.pos_), "tag": str(root.tag_), "lemma": checked_lemma(str(root.text), str(root.lemma_ or root.text), str(root.pos_)),
                "morph": {str(k): str(v) for k, v in morph.items()}, "dep": str(root.dep_),
                "head": str(root.head.text), "head_pos": str(root.head.pos_), "root": root.head.i == root.i}

    @staticmethod
    def role_of(parse: dict, pos: str) -> dict | None:
        dep = parse.get("dep")
        if not dep or pos in ("PUNCT", "SPACE"):
            return None
        if parse.get("root") or dep == "ROOT":
            if pos in ("VERB", "AUX"):
                return {"dep": dep, "label": "main verb", "text": "the main verb of its sentence", "head": None}
            return {"dep": dep, "label": "main word", "text": "the main word of its sentence", "head": None}
        label, phrase = ROLES.get(dep, ROLES["dep"])
        head = parse.get("head") or ""
        return {"dep": dep, "label": label, "text": phrase.format(h=head), "head": head}

    # ---- the group's words
    def _lexicon(self, group_id: str | None) -> dict[str, list[dict]]:
        return self.c.observe.lexicon(group_id) if group_id else {}

    @staticmethod
    def _source_entry(lex: dict[str, list[dict]], form: str, pos: str, lemma: str) -> tuple[dict | None, str | None]:
        """The group's own entry for `form`: in its part of speech first, then in another when the lemma agrees."""
        low = form.casefold()
        for entry in lex.get(pos, []):
            if entry["form"].casefold() == low:
                return entry, pos
        for other, entries in lex.items():
            if other == pos:
                continue
            for entry in entries:
                if entry["form"].casefold() == low and (entry.get("lemma") or "").casefold() == lemma:
                    return entry, other
        return None, None

    @staticmethod
    def _best(entry: dict) -> dict | None:
        occ = entry.get("occurrences") or []
        return min(occ, key=lambda o: (o["rank"] if o["rank"] is not None else 10 ** 9)) if occ else None

    # ---- keep the form
    def slot_tag(self, row, state, slot: dict) -> str:
        """The tag of the word the slot was written with, in its sentence: "VBD" for walked, "NNS" for notes."""
        text, cs = state.text, slot["cs"]
        original = slot["original"]
        if slot["mark"] is not None and original != slot["current"]:
            text = text[:cs] + original + text[slot["ce"]:]
        parse = self.parse_word(text, cs, cs + len(original))
        return parse["tag"] if parse["pos"] == slot["pos"] else ""

    def keep_form_candidates(self, group_id: str, pos: str, original: str, tag: str, current: str,
                             cands: list[dict]) -> list[dict]:
        """The swap candidates in the form of the word they replace.

        One entry per lemma of the group's words for `pos`: its source spelling in that form when the passages have it
        (walked -> drifted), otherwise a form made from the lemma (drift -> drifted), marked `generated`. Falls back to
        `cands` unchanged for kinds of word that do not inflect, or when nothing qualifies.
        """
        if pos not in INFLECTABLE or not tag or getAllInflections is None:
            return cands
        want = target_tags(tag)
        lex = self._lexicon(group_id).get(pos, [])
        lemmas: OrderedDict[str, list[dict]] = OrderedDict()
        for entry in lex:
            lemmas.setdefault((entry.get("lemma") or entry["form"]).casefold(), []).append(entry)
        low = original.casefold()
        out: list[dict] = []
        for lemma, entries in lemmas.items():
            table = inflections(lemma, pos)
            sourced = [e for e in entries if want & tags_of(e["form"], lemma, pos)]
            if sourced:
                out.extend(e for e in sourced if e["form"].casefold() != low)
                continue
            for made in table:
                if want & set(made["tags"]) and made["form"].casefold() != low:
                    out.append({"form": mirror_case(made["form"], current), "lemma": lemma, "occurrences": [],
                                "generated": True})
                    break
        seen: set[str] = set()
        unique = [c for c in out if not (c["form"].casefold() in seen or seen.add(c["form"].casefold()))]
        return unique or cands

    # ---- the language line and the forms
    def language(self, variant_id: str, query: dict) -> dict:
        row, state = self._subject(variant_id)
        slot = self._slot(row, state, query)
        group_id = query.get("group_id") or row["group_id"]
        if group_id:
            self.c.observe.get_group(group_id)
        parse = self.parse_word(state.text, slot["cs"], slot["ce"])
        pos, current = slot["pos"], slot["current"]
        lemma = parse["lemma"] or current.casefold()
        tag = parse["tag"] if parse["pos"] == pos else ""    # a "Treat as" override can disagree with the parse
        detail = detail_of(pos, tag)
        lex = self._lexicon(group_id)
        show_lemma = pos in LEXICAL
        line = [POS_NAMES.get(pos, "word")]
        if detail:
            line.append(detail)
        if show_lemma:
            line.append(f"lemma {lemma}")
        # all the forms, from the library, each marked with whether the passages have it
        forms = []
        known = inflections(lemma, pos)
        if known and not any(e["form"].casefold() == current.casefold() for e in known):
            known = [*known, {"form": current, "tags": [tag] if tag else [], "label": detail or "as written",
                              "source": "text"}]
        for e in known:
            entry, found_pos = self._source_entry(lex, e["form"], pos, lemma) if group_id else (None, None)
            best = self._best(entry) if entry else None
            forms.append({"form": e["form"], "tags": e["tags"], "label": e["label"], "made_by": e["source"],
                          "in_sources": None if not group_id else entry is not None,
                          "passages": len(entry["occurrences"]) if entry else 0,
                          "rank": best["rank"] if best else None,
                          "current": e["form"].casefold() == current.casefold(),
                          "original": e["form"].casefold() == slot["original"].casefold() and slot["mark"] is not None})
        # every form of the lemma the passages hold, whatever the library says (the source's own spellings)
        in_passages = []
        seen: set[str] = set()
        for entry_pos, entries in lex.items():
            for entry in entries:
                if (entry.get("lemma") or "").casefold() == lemma and entry["form"].casefold() not in seen:
                    seen.add(entry["form"].casefold())
                    in_passages.append({"form": entry["form"], "pos": entry_pos, "count": len(entry["occurrences"])})
        in_passages.sort(key=lambda f: (-f["count"], f["form"].casefold()))
        out = {"variant_id": variant_id, "revision": row["revision"], "char_start": slot["cs"], "char_end": slot["ce"],
               "word": current, "original": slot["original"] if slot["mark"] is not None else None,
               "pos": pos, "pos_name": POS_NAMES.get(pos, "word"), "tag": tag, "detail": detail,
               "lemma": lemma if show_lemma else None, "morph": parse["morph"], "line": " · ".join(line),
               "role": self.role_of(parse, pos), "forms": forms, "lemma_forms": in_passages if show_lemma else [],
               "group_id": group_id, "generated": bool(slot["mark"] is not None and slot["mark"].chunk_id is None
                                                       and slot["mark"].current != slot["mark"].original)}
        if query.get("keep_form") and group_id:
            cands = self.c.candidates(group_id, pos, slot["original"])
            out["cycle_forms"] = [c["form"] for c in self.keep_form_candidates(
                group_id, pos, slot["original"], self.slot_tag(row, state, slot), current, cands)]
        return out

    # ---- the ranked list
    @staticmethod
    def rank_by_source(items: list[dict], context: dict) -> list[dict]:
        """The order a click cycles through: best passage first (the passage ranks come from the group's own search),
        then, within a passage, the words most distinctive to the group first (the lexicon's order, `observe.swap_order`,
        which the items arrive in: the sort is stable). Forms made to fit the slot (no passage) come last, A to Z.
        With keep-the-form on, forms that fit the slot come before the rest."""
        def key(i: dict):
            return (0 if i.get("form_match", True) else 1, i["rank"] if i["rank"] is not None else 10 ** 9,
                    i["form"].casefold() if i.get("generated") else "")
        return sorted(items, key=key)

    RANKERS: dict[str, Callable[[list[dict], dict], list[dict]]] = {}   # filled below; steering.py adds "theme"

    def candidate_list(self, variant_id: str, query: dict) -> dict:
        row, state = self._subject(variant_id)
        slot = self._slot(row, state, query)
        group_id = query.get("group_id") or row["group_id"]
        if not group_id:
            raise err("invalid_request", "group_id is required.", 422, field="group_id")
        if row["group_id"] is not None and row["group_id"] != group_id:
            raise err("variant_bound_to_other_group", "This variant is bound to a different paragraph group.", 409,
                      bound_group_id=row["group_id"])
        self.c.observe.get_group(group_id)
        ranking = query.get("ranking") or "source"
        ranker = self.RANKERS.get(ranking)
        if ranker is None:
            raise err("invalid_request", "ranking must be one of " + ", ".join(sorted(self.RANKERS)) + ".", 422, field="ranking")
        pos, original = slot["pos"], slot["original"]
        lex = self._lexicon(group_id).get(pos, [])
        low = original.casefold()
        keep = bool(query.get("keep_form"))
        fitting: set[str] | None = None
        if keep:
            tag = self.slot_tag(row, state, slot)
            fits = self.keep_form_candidates(group_id, pos, original, tag, slot["current"], [])
            fitting = {f["form"].casefold() for f in fits}
        items = []
        for entry in lex:
            if entry["form"].casefold() == low:
                continue
            best = self._best(entry)
            items.append({"form": entry["form"], "lemma": entry.get("lemma") or entry["form"].casefold(), "pos": pos,
                          "rank": best["rank"] if best else None, "score": best["score"] if best else None,
                          "count": len(entry["occurrences"]), "in_sources": True, "generated": False,
                          "form_match": True if fitting is None else entry["form"].casefold() in fitting,
                          "current": entry["form"] == slot["current"]})
        if fitting is not None:      # forms made to fit the slot are offered too, marked as made
            have = {i["form"].casefold() for i in items}
            for made in self.keep_form_candidates(group_id, pos, original, self.slot_tag(row, state, slot),
                                                  slot["current"], []):
                if made.get("generated") and made["form"].casefold() not in have:
                    items.append({"form": made["form"], "lemma": made["lemma"], "pos": pos, "rank": None, "score": None,
                                  "count": 0, "in_sources": False, "generated": True, "form_match": True,
                                  "current": made["form"] == slot["current"]})
        q = (query.get("q") or "").strip().casefold()
        if q:
            items = [i for i in items if q in i["form"].casefold() or q in i["lemma"].casefold()]
        context = {"variant_id": variant_id, "pos": pos, "original": original, "group_id": group_id, "keep_form": keep}
        steer_out = None
        if ranking == "theme":       # the theme ranker needs a steer (3C): a saved theme, a saved label or typed phrases
            from . import steering   # noqa: PLC0415
            if query.get("steer") is None:
                raise err("invalid_steer", "Ranking by theme needs a theme: give theme_id, label_id or phrases.", 422)
            context["steering"] = steering.steering_of(self.c.service)
            context["steer"] = context["steering"].for_group(group_id, query["steer"])
            steer_out = context["steer"].public()
        ranked = ranker(items, context)
        total = len(ranked)
        offset = max(0, int(query.get("offset") or 0))
        limit = min(max(1, int(query.get("limit") or 200)), 500)
        return {"variant_id": variant_id, "revision": row["revision"], "pos": pos, "original": original,
                "word": slot["current"], "group_id": group_id, "ranking": ranking, "keep_form": keep, "query": q,
                "total": total, "offset": offset, "steer": steer_out, "items": ranked[offset:offset + limit]}

    # ---- choosing
    def choose(self, variant_id: str, payload: dict) -> dict:
        """POST /variants/{id}/choose {expected_revision, char_start, char_end, group_id, form, via}.

        `via` is "list" (a word of the ranked list, exactly what a click on it would have swapped in) or "forms" (another
        form of the word: any of its inflections, from the passages or made). Same change, same undo.
        """
        c = self.c
        reject_unknown(payload, {"expected_revision", "char_start", "char_end", "group_id", "form", "via"})
        row = c.get_variant(variant_id)
        group_id = payload.get("group_id")
        if not isinstance(group_id, str):
            raise err("invalid_request", "group_id is required.", 422, field="group_id")
        if row["group_id"] is not None and row["group_id"] != group_id:
            raise err("variant_bound_to_other_group", "This variant is bound to a different paragraph group.", 409,
                      bound_group_id=row["group_id"])
        form, via = payload.get("form"), payload.get("via", "list")
        if not isinstance(form, str) or not form.strip() or len(form) > 80 or any(ch.isspace() for ch in form.strip()):
            raise err("invalid_request", "form must be one word.", 422, field="form")
        form = form.strip()
        if via not in ("list", "forms"):
            raise err("invalid_request", "via must be list or forms.", 422, field="via")
        c._revision(payload, row)
        c.observe.get_group(group_id)
        state = c._state(row)
        slot = self._slot(row, state, payload)
        cs, ce, pos, original, current, mark = slot["cs"], slot["ce"], slot["pos"], slot["original"], slot["current"], slot["mark"]
        if mark is None and state.overlapping(cs, ce):
            raise err("span_overlaps_change", "That span overlaps a word that was already swapped.", 422)
        lex = self._lexicon(group_id)
        provenance, generated = None, False
        if via == "list":
            entry = next((e for e in lex.get(pos, []) if e["form"] == form), None) or \
                next((e for e in lex.get(pos, []) if e["form"].casefold() == form.casefold()), None)
            if entry is None:
                raise err("not_a_candidate", f"“{form}” is not one of this group’s {pos} words.", 422, form=form, pos=pos)
            after = entry["form"]
            provenance = self._best(entry)
        else:
            parse = self.parse_word(state.text, cs, ce)
            lemma = parse["lemma"] or current.casefold()
            made = {e["form"].casefold(): e for e in inflections(lemma, pos)}
            entry, _ = self._source_entry(lex, form, pos, lemma)
            if entry is None and form.casefold() not in made:
                raise err("not_a_form", f"“{form}” is not a form of “{lemma}”.", 422, form=form, lemma=lemma)
            after = mirror_case(entry["form"] if entry else made[form.casefold()]["form"], current)
            provenance = self._best(entry) if entry else None
            generated = entry is None
        if after == current:
            raise err("no_change", "The word is already that.", 422)
        if mark is not None and after == mark.original:
            kind, provenance = "revert", None
        else:
            kind = "cycle" if mark is not None else "swap"
        change = {"kind": kind, "char_start": cs, "char_end": ce, "before": current, "after": after, "pos": pos,
                  "group_id": group_id}
        fix = article_fix(state.text, cs, after)
        if fix is not None and state.mark_at(fix[0], fix[1]) is None:
            art_start, art_end, article = fix
            change.update(char_start=art_start, before=state.text[art_start:ce],
                          after=f"{article}{state.text[art_end:cs]}{after}")
        if provenance:
            change.update(chunk_id=provenance["chunk_id"], chunk_char_start=provenance["char_start"],
                          chunk_char_end=provenance["char_end"], rank=provenance["rank"], score=provenance["score"])
        with c.db.tx():
            saved = c.save_swap(row, state, change)
            if row["group_id"] is None:      # the first swap binds the variant to its group, for good
                c.db.run("UPDATE variant SET group_id=? WHERE id=? AND group_id IS NULL", (group_id, variant_id))
        return c._response(variant_id, saved, candidate={
            "position": -1, "count": len(lex.get(pos, [])), "form": after, "original": original, "pos": pos,
            "via": via, "generated": generated},
            source_chunk=None if provenance is None else {
                "chunk_id": provenance["chunk_id"], "char_start": provenance["char_start"],
                "char_end": provenance["char_end"], "rank": provenance["rank"], "score": provenance["score"]})

    # ---- highlight by structure
    def _passage_words(self, member: dict) -> list[dict]:
        key = (member["chunk_id"], sha256_text(member["text"]))
        with self._lock:
            hit = self._passages.get(key)
            if hit is not None:
                self._passages.move_to_end(key)
                return hit
        text = member["text"]
        words = [(s, e) for s, e, w in tokenize(text) if w]
        out: list[dict] = []
        for start in range(0, len(words), 20_000):
            batch = words[start:start + 20_000]
            tagged = self.c.extractor.tag_poem(text, [{"occurrence": i, "start": s, "end": e}
                                                      for i, (s, e) in enumerate(batch)])["occurrences"]
            out.extend({"start": t["start"], "end": t["end"], "pos": t["pos"]} for t in tagged)
        with self._lock:
            self._passages[key] = out
            while len(self._passages) > 600:
                self._passages.popitem(last=False)
        return out

    @staticmethod
    def pos_similarity(a: str, b: str) -> float:
        if a == b:
            return 1.0
        if {a, b} <= {"NOUN", "PROPN"} or {a, b} <= {"VERB", "AUX"}:
            return 0.5
        return 0.0

    @classmethod
    def best_window(cls, pattern: list[str], words: list[dict]) -> tuple[int, float] | None:
        """The start index and score of the stretch of `words` that matches `pattern` best (earliest wins a tie)."""
        n = len(pattern)
        if n == 0 or len(words) < n:
            return None
        best: tuple[int, float] | None = None
        for i in range(len(words) - n + 1):
            score = sum(cls.pos_similarity(pattern[k], words[i + k]["pos"]) for k in range(n)) / n
            if best is None or score > best[1] + 1e-9:
                best = (i, score)
                if score >= 1.0:
                    break
        return best

    @staticmethod
    def accepted(score: float, n: int) -> bool:
        """A stretch of one or two words must match exactly; a longer one may differ in a place or two."""
        return score >= 1.0 - 1e-9 if n <= 2 else score >= 0.67

    def structure(self, variant_id: str, payload: dict) -> dict:
        """POST /variants/{id}/structure {char_start, char_end, group_id?}: the part-of-speech pattern of a selected
        stretch of the poem and the closest matching stretch of each passage of the group. Changes nothing."""
        reject_unknown(payload, {"char_start", "char_end", "group_id"})
        row, state = self._subject(variant_id)
        cs, ce = self.c._span(payload, len(row["current_text"]))
        tokens = self.c.variant_tokens(row["current_text"], state)
        words = [t for t in tokens if t["is_word"] and t["char_start"] < ce and t["char_end"] > cs]
        if not words:
            raise err("not_a_word", "Select at least one word.", 422)
        if len(words) > MAX_STRUCTURE_WORDS:
            raise err("selection_too_long", f"Select {MAX_STRUCTURE_WORDS} words or fewer.", 422, limit=MAX_STRUCTURE_WORDS)
        pattern = [t["pos"] or "X" for t in words]
        group_id = payload.get("group_id") or row["group_id"]
        out = {"variant_id": variant_id, "revision": row["revision"], "char_start": words[0]["char_start"],
               "char_end": words[-1]["char_end"], "pattern": [{"text": t["text"], "pos": t["pos"] or "X"} for t in words],
               "group_id": group_id, "needs_group": group_id is None, "matches": [], "checked": 0}
        if group_id is None:
            return out
        self.c.observe.get_group(group_id)
        matches = []
        members = self.c.observe.group_members(group_id, include_excluded=False)
        for member in members:
            tagged = self._passage_words(member)
            hit = self.best_window(pattern, tagged)
            if hit is None or not self.accepted(hit[1], len(pattern)):
                continue
            window = tagged[hit[0]:hit[0] + len(pattern)]
            matches.append({"chunk_id": member["chunk_id"], "char_start": window[0]["start"], "char_end": window[-1]["end"],
                            "score": round(hit[1], 3), "exact": hit[1] >= 1.0 - 1e-9, "rank": member["rank"],
                            "pattern": [w["pos"] for w in window]})
        matches.sort(key=lambda m: (-m["score"], m["rank"] if m["rank"] is not None else 10 ** 9))
        out["checked"] = len(members)
        out["matches"] = matches[:MAX_STRUCTURE_MATCHES]
        return out


LanguageTools.RANKERS["source"] = LanguageTools.rank_by_source


def tools(compose: Any) -> LanguageTools:
    """The language tools of a Compose, made on first use."""
    t = getattr(compose, "_language_tools", None)
    if t is None:
        t = LanguageTools(compose)
        compose._language_tools = t
    return t
