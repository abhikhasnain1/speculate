"""Bounded expression parsing and full-dimensional query arithmetic, without eval."""
from __future__ import annotations

import math
import re

import numpy as np

from .errors import WispError

MAX_OPERANDS = 12
MAX_EXPRESSION = 500
_NUMBER = r"(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?"
_WEIGHT = re.compile(rf"^([+-]?{_NUMBER})\s*\*\s*(.+)$", re.S)


def invalid(message: str) -> WispError:
    return WispError("invalid_arithmetic", message, status_code=422)


def parse_expression(text: str) -> list[dict]:
    """Binary minus requires surrounding whitespace; hyphens stay in bare terms.

    Plus is an operator outside quotes, except in an exponent. Quoted phrases
    retain operator characters exactly. Only quote/backslash escapes are allowed.
    """
    if not isinstance(text, str) or not text.strip() or len(text) > MAX_EXPRESSION:
        raise invalid("Enter an expression of 1–500 characters.")
    pieces, current = [], []
    quote, escaped, sign = None, False, 1.0
    for i, original in enumerate(text):
        if quote:
            current.append(original)
            if escaped:
                escaped = False
            elif original == "\\":
                escaped = True
            elif original == quote:
                quote = None
            continue
        if original in ('"', "'"):
            quote = original
            current.append(original)
            continue
        char = {"−": "-", "×": "*"}.get(original, original)
        exponent = i > 0 and text[i - 1] in "eE" and i + 1 < len(text) and text[i + 1].isdigit()
        binary_minus = char == "-" and i > 0 and text[i - 1].isspace() and i + 1 < len(text) and text[i + 1].isspace()
        leading = not pieces and not "".join(current).strip() and char in "+-"
        if leading:
            # One leading sign, not a sequence of operators.
            if current:
                current = []
            if i > 0 and text[:i].strip():
                raise invalid("Use one sign before a term or coefficient.")
            sign = -1.0 if char == "-" else 1.0
        elif (char == "+" and not exponent) or binary_minus:
            chunk = "".join(current).strip()
            if not chunk:
                raise invalid("Put a term on each side of an operator.")
            pieces.append((sign, chunk))
            sign, current = (-1.0 if char == "-" else 1.0), []
        else:
            # An embedded minus character is part of a bare term, not an
            # operator: preserve its spelling just as for ordinary hyphens.
            current.append(original if original == "−" and not exponent else char)
    if quote or escaped:
        raise invalid("Close each quoted phrase before searching.")
    chunk = "".join(current).strip()
    if not chunk:
        raise invalid("Finish the expression with a term.")
    pieces.append((sign, chunk))
    if len(pieces) > MAX_OPERANDS:
        raise invalid("Use at most 12 operands.")
    operands = []
    for sign, chunk in pieces:
        match = _WEIGHT.fullmatch(chunk)
        coefficient = sign * float(match.group(1)) if match else sign
        term = match.group(2).strip() if match else chunk
        if not math.isfinite(coefficient):
            raise invalid("Coefficients must be finite numbers.")
        if term[:1] in ('"', "'"):
            if len(term) < 2 or term[-1] != term[0]:
                raise invalid("Quote the whole phrase, with no text after its closing quote.")
            result, escape = [], False
            for char in term[1:-1]:
                if escape:
                    if char not in (term[0], "\\"):
                        raise invalid("Only quotes and backslashes need escaping inside a phrase.")
                    result.append(char)
                    escape = False
                elif char == "\\":
                    escape = True
                elif char == term[0]:
                    raise invalid("Separate quoted phrases with + or -.")
                else:
                    result.append(char)
            if escape:
                raise invalid("Finish the escaped character inside the phrase.")
            term = "".join(result)
        elif any(c.isspace() or c in "*()/^=\"'" for c in term):
            raise invalid('Use quoted phrases and +, - or a number followed by *. Example: "science fiction" + 0.8 * gorilla.')
        if not term.strip():
            raise invalid("Operands cannot be empty.")
        operands.append({"text": term, "coefficient": coefficient})
    return operands


def query_definition(request: dict) -> dict:
    if not isinstance(request, dict) or set(request) - {"mode", "text", "coefficients", "top_k", "retrieval_mode", "request_id"}:
        raise invalid("The query contains unsupported settings.")
    mode, text = request.get("mode", "text"), request.get("text")
    if mode not in ("text", "arithmetic"):
        raise invalid("Choose text search or arithmetic.")
    if not isinstance(text, str) or not text.strip() or len(text) > MAX_EXPRESSION:
        raise invalid("Enter a query of 1–500 characters.")
    operands = parse_expression(text) if mode == "arithmetic" else [{"text": text, "coefficient": 1.0}]
    coefficients = request.get("coefficients")
    if coefficients is not None:
        try:
            valid = (mode == "arithmetic" and isinstance(coefficients, list) and len(coefficients) == len(operands)
                     and all(type(x) in (int, float) and math.isfinite(float(x)) for x in coefficients))
        except (ValueError, OverflowError):
            valid = False
        if not valid:
            raise invalid("Supply one finite signed coefficient for each arithmetic operand.")
        operands = [{**operand, "coefficient": float(weight)} for operand, weight in zip(operands, coefficients)]
    k = request.get("top_k", 5)
    scope = request.get("retrieval_mode", "combined")
    if type(k) is not int or not 1 <= k <= 50 or scope not in ("combined", "per_book"):
        raise invalid("Choose 1–50 results in combined or per-book scope.")
    request_id = request.get("request_id", "")
    if not isinstance(request_id, str) or len(request_id) > 120:
        raise invalid("Request identifiers support up to 120 characters.")
    return {"mode": mode, "text": text, "operands": operands, "top_k": k, "retrieval_mode": scope,
            "metric": "cosine", "combination": "weighted_sum_of_unit_query_operands", "version": 1}


def combine_vectors(vectors: np.ndarray, coefficients: list[float]) -> tuple[np.ndarray, np.ndarray]:
    rows = np.asarray(vectors, dtype=np.float64)
    weights = np.asarray(coefficients, dtype=np.float64)
    if rows.ndim != 2 or weights.shape != (len(rows),) or not np.isfinite(rows).all() or not np.isfinite(weights).all():
        raise invalid("Operand vectors and coefficients must be finite and aligned.")
    norms = np.linalg.norm(rows, axis=1)
    if not len(rows) or np.any(norms <= np.finfo(np.float64).tiny):
        raise invalid("A query operand has no defined vector direction.")
    rows = rows / norms[:, None]
    scale = float(np.max(np.abs(weights)))
    if scale == 0:
        raise WispError("undefined_query", "These weights produce no search direction. Change a term or coefficient.", status_code=422)
    scaled = weights / scale
    combined = scaled @ rows
    norm = float(np.linalg.norm(combined))
    # Relative to total contribution, so uniformly tiny valid weights still work.
    if norm <= 1e-7 * float(np.sum(np.abs(scaled))):
        raise WispError("undefined_query", "These terms cancel to a near-zero vector. Change a term or coefficient.", status_code=422)
    with np.errstate(over="ignore", invalid="ignore"):
        raw = combined * scale
    if not np.isfinite(raw).all():
        raise invalid("The weighted vector exceeds the supported numeric range. Reduce the coefficients.")
    return raw, combined / norm
