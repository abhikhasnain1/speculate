"""Small English grammar helpers for swaps: a/an before the swapped word, and singular/plural agreement.

Rule-based and deterministic, with no language model: a swap must never invent text, only keep the words around it
grammatical. The desktop's mock engine and the renderer carry the same rules (`src/lib/grammar.ts`); the two share a
table of cases in their tests, so change them together.
"""
from __future__ import annotations

import re

# "an" before a consonant letter that is pronounced with a vowel sound, and "a" before a vowel letter that is not.
_AN_PREFIXES = ("hour", "honest", "honor", "honour", "heir")
_A_PREFIXES = ("uni", "use", "usu", "uti", "uto", "uku", "eu", "ubiq", "ewe", "ura")
_A_WORDS = re.compile(r"^(one|once)(?![a-z])")
# "uni" words that begin with a vowel sound after all: uninformed, unimportant, unidentified.
_UNI_AN = re.compile(r"^uni[nmd]")
# Letters whose names begin with a vowel sound, for acronyms (an FBI, an MP, a UN is read "a U-N": U is a consonant sound).
_VOWEL_LETTER_NAMES = set("AEFHILMNORSX")

_ARTICLE_BEFORE = re.compile(r"(?<![\w'’-])(a|an)(\s+)$", re.IGNORECASE)

_SINGULAR_S = {"gas", "atlas", "bias", "canvas", "lens", "news", "series", "species", "chaos", "cosmos", "ethos",
               "pathos", "bus", "plus", "minus", "thus", "this", "his", "its", "yes", "was", "has", "does", "always",
               "perhaps", "sometimes", "across", "afterwards", "towards", "upwards", "whereas", "iris", "tennis",
               "physics", "mathematics", "politics", "ethics", "athletics", "alias", "virus", "campus", "bonus"}
_IRREGULAR_PLURALS = {"men", "women", "children", "people", "feet", "teeth", "geese", "mice", "lice", "oxen", "dice"}


def _letters(word: str) -> str:
    return re.sub(r"^[^A-Za-z]+", "", word)


def takes_an(word: str) -> bool:
    """True when `word` is pronounced with a vowel sound, so it follows "an"."""
    w = _letters(word)
    if not w:
        return False
    if len(w) > 1 and w.isupper() and w.isalpha():              # an acronym, read letter by letter
        return w[0] in _VOWEL_LETTER_NAMES
    low = w.lower()
    if len(low) > 1 and low[1] == "-":                          # x-ray, e-mail, T-shirt: the letter is said by name
        return low[0].upper() in _VOWEL_LETTER_NAMES
    if low.startswith(_AN_PREFIXES):
        return True
    if _UNI_AN.match(low):
        return True
    if low.startswith(_A_PREFIXES) or _A_WORDS.match(low):
        return False
    return low[0] in "aeiou"


def article_for(word: str, current: str) -> str:
    """The article ("a" or "an") that fits `word`, in the same capitalisation as `current`."""
    new = "an" if takes_an(word) else "a"
    if len(current) > 1 and current.isupper():
        return new.upper()
    if current[:1].isupper():
        return new.capitalize()
    return new


def article_fix(text: str, word_start: int, new_word: str) -> tuple[int, int, str] | None:
    """The article before the word at `word_start`, when it must change for `new_word`.

    Returns (article_start, article_end, new_article), or None when there is no article right before the word or it
    already fits.
    """
    m = _ARTICLE_BEFORE.search(text[:word_start])
    if m is None:
        return None
    current = m.group(1)
    fixed = article_for(new_word, current)
    return None if fixed == current else (m.start(1), m.end(1), fixed)


def is_plural(word: str) -> bool:
    low = word.lower().strip("'’")
    if low in _IRREGULAR_PLURALS:
        return True
    if len(low) < 3 or not low.endswith("s") or low in _SINGULAR_S:
        return False
    return not low.endswith(("ss", "us", "is", "ous", "'s", "’s"))


def same_number(forms: list[dict], original: str, pos: str) -> list[dict]:
    """The candidates that agree in number with `original` (nouns only). Everything when none of them do."""
    if pos != "NOUN":
        return forms
    plural = is_plural(original)
    same = [f for f in forms if is_plural(f["form"]) == plural]
    return same or forms


_ROMAN = re.compile(r"^(?=[ivxlcdm])m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$", re.IGNORECASE)
_ROMAN_WORDS = {"mix", "mild", "mi", "di", "li", "dim", "mid", "did", "lid", "mill", "civil"}


def is_swappable_form(form: str, pos: str = "") -> bool:
    """False for tokens that are not words to swap in: page references ("p.", "pp."), abbreviations, single letters,
    numbers and roman numerals ("xiv", "XII"). Real words ("mix", "I" as a pronoun, "a" as an article) stay."""
    word = form.strip()
    if not word or not any(ch.isalpha() for ch in word):
        return False
    if any(ch.isdigit() for ch in word) or word.endswith("."):
        return False
    letters = [ch for ch in word if ch.isalpha()]
    if len(letters) == 1:
        # one letter is a word only as the article "a" or the pronoun "I", never a noun, verb or adjective
        return word.lower() in ("a", "i") and pos not in ("NOUN", "PROPN", "VERB", "ADJ", "ADV")
    return not (_ROMAN.match(word) and word.lower() not in _ROMAN_WORDS)
