"""A small shared tokenizer: lower-case content words, English stop words dropped, simple plural folding.

Used for region labels now and for "Distinctive words" later. No model is loaded: it is regex, a set lookup and a
cached fold, so tokenising 20k passages takes a couple of seconds. `words()` keeps the surface forms (to show a real
word in a label), `tokens()` folds them (to count "machine" and "machines" together).
"""
from __future__ import annotations

import re
from functools import lru_cache

_WORD = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)?")
MIN_LENGTH = 3

STOP_WORDS: frozenset[str] = frozenset("""
a about above across after afterwards again against all almost alone along already also although always am among amongst
an and another any anyone anything anyway anywhere are aren around as at away back be became because become becomes
becoming been before beforehand behind being below beside besides between beyond both but by call came can cannot could
couldn did didn do does doesn doing don done down during each either else elsewhere enough even ever every everyone
everything everywhere except few first for former formerly from further get gets getting give given gave go goes going
gone got had hadn has hasn have haven having he hence her here hereafter hereby herein hers herself him himself his how
however i if in indeed instead into is isn it its itself just keep kept last later latter least less let like likely
made make makes many may maybe me meanwhile might mine more moreover most mostly much must my myself namely neither
never nevertheless next no nobody none nor not nothing now nowhere of off often on once one ones only onto or other
others otherwise our ours ourselves out over own per perhaps put rather really same say saying says said see seem seemed
seeming seems seen several shall she should shouldn since so some somehow someone something sometime sometimes
somewhere still such take taken than that the their theirs them themselves then thence there thereafter thereby
therefore therein these they thing things this those though through throughout thus to together too toward towards
under until up upon us use used uses using very via was wasn we well went were weren what whatever when whence whenever
where whereafter whereas whereby wherein whereupon wherever whether which while whither who whoever whole whom whose why
will with within without won would wouldn yes yet you your yours yourself yourselves
ve ll re don didn isn wasn aren couldn wouldn shouldn hasn haven hadn doesn
mr mrs ms dr st chapter page pages
""".split())

_KEEP_S = ("ss", "us", "is", "ics", "ous")


@lru_cache(maxsize=None)
def fold(word: str) -> str:
    """Folds a plural to its singular: 'bodies' -> 'body', 'machines' -> 'machine', 'glass' stays 'glass'."""
    w = word
    if len(w) <= 3 or w.endswith(_KEEP_S):
        return w
    if w.endswith("ies") and len(w) > 4:
        return w[:-3] + "y"
    if w.endswith(("sses", "xes", "ches", "shes", "zes")):
        return w[:-2]
    if w.endswith("s"):
        return w[:-1]
    return w


def words(text: str) -> list[str]:
    """Lower-case content words in order of appearance, surface forms (stop words and short words dropped)."""
    out = []
    for raw in _WORD.findall(text.casefold()):
        w = raw.replace("’", "'")
        if "'" in w:
            w = w.split("'", 1)[0]
        if len(w) >= MIN_LENGTH and w not in STOP_WORDS:
            out.append(w)
    return out


def tokens(text: str) -> list[str]:
    """Folded content words: what to count."""
    out = []
    for w in words(text):
        f = fold(w)
        if len(f) >= MIN_LENGTH and f not in STOP_WORDS:
            out.append(f)
    return out


# ---------------------------------------------------------------------------------------------- proper nouns
# A name is a word written with a capital in the middle of sentences. No model is needed for that: "Stark" says "said
# Stark" and "Then Stark ..." again and again, while "stark" (the adjective) is written in lower case. A capital at the
# start of a sentence says nothing, so it is not counted either way.
_OPENERS = frozenset("\"'\u201c\u2018\u00ab([{*_")
_ENDS = frozenset(".!?:\u2026")
_TITLES = frozenset("mr mrs ms miss dr st prof capt col gen sgt lt mt fr rev hon sir lord lady".split())
_BEFORE = re.compile(r"[^\W\d_]+$")


def _starts_sentence(text: str, i: int) -> bool:
    j = i - 1
    newline = False
    while j >= 0 and (text[j].isspace() or text[j] in _OPENERS):
        newline = newline or text[j] == "\n"
        j -= 1
    if j < 0 or newline:
        return True
    if text[j] not in _ENDS:
        return False
    if text[j] == ".":
        m = _BEFORE.search(text[max(0, j - 8):j])
        if m and m.group().casefold() in _TITLES:          # "Mr. Stark": the full stop belongs to the title
            return False
    return True


def word_cases(text: str) -> list[tuple[str, str]]:
    """(content word, how it was written) for every content word, in order. The word is lower case, as `words()` gives it.
    How it was written: 'cap' (a capital in the middle of a sentence), 'init' (a capital that starts a sentence),
    'caps' (ALL CAPITALS: a heading or shouting) or 'low' (lower case)."""
    out = []
    for m in _WORD.finditer(text):
        raw = m.group()
        w = raw.casefold().replace("\u2019", "'")
        if "'" in w:
            w = w.split("'", 1)[0]
        if len(w) < MIN_LENGTH or w in STOP_WORDS:
            continue
        head = raw.split("'", 1)[0].split("\u2019", 1)[0]
        if len(head) > 1 and head.isupper():
            kind = "caps"
        elif head[:1].isupper():
            kind = "init" if _starts_sentence(text, m.start()) else "cap"
        else:
            kind = "low"
        out.append((w, kind))
    return out


PROPER_MIN = 2          # written with a capital in mid-sentence at least this often ...
PROPER_SHARE = 0.6      # ... and in at least this share of the times it is written at all (lower case or capital)
