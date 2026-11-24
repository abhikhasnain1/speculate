"""Frozen bounded research figures: vector drawing from data, never a viewport."""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
import math
from typing import Any

from .errors import WispError

MAX_FIGURES = 8
MAX_FIGURE_BYTES = 2_000_000
MAX_PRINT_POINTS = 512
KINDS = {"compass", "heatmap", "ribbon", "constellation", "disagreement", "telescope", "trail"}
TITLES = {"compass": "Two-query compass", "heatmap": "Query variation heatmap",
          "ribbon": "Book relevance ribbon", "constellation": "Passage constellation",
          "disagreement": "Model disagreement", "telescope": "Context telescope",
          "trail": "Composition trail"}


def _encoded(value: Any) -> bytes:
    try:
        return json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False,
                          separators=(",", ":")).encode("utf-8")
    except (TypeError, ValueError) as exc:
        raise WispError("invalid_research_figure", "Research figures require finite JSON data.") from exc


def _number(value: Any) -> float | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise WispError("invalid_research_figure", "Figure values must be finite numbers or unavailable.")
    return float(value)


def _index(value: Any, length: int, label: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value < length:
        raise WispError("invalid_research_figure", f"Choose an available {label} for this figure.")
    return value


def _sample_indices(length: int, limit: int) -> list[int]:
    if length <= limit:
        return list(range(length))
    return [round(i * (length - 1) / (limit - 1)) for i in range(limit)]


def _print_indices(passages: list[dict], limit: int, selected: list[str]) -> list[int]:
    """Retain selected identities, fill evenly from source order, never duplicate."""
    selected_set = set(selected)
    retained = [i for i, passage in enumerate(passages) if passage["passage_id"] in selected_set][:limit]
    remaining = [i for i in range(len(passages)) if i not in retained]
    capacity = limit - len(retained)
    if capacity == 1:
        retained.extend(remaining[:1])
    elif capacity:
        retained.extend(remaining[i] for i in _sample_indices(len(remaining), capacity))
    return sorted(retained)


def freeze_figure(experiment: dict[str, Any], options: dict[str, Any]) -> dict[str, Any]:
    """Freeze server-owned data. The API must resolve telescope/trail references."""
    kind = options.get("kind", options.get("view", "compass"))
    if kind not in KINDS:
        raise WispError("invalid_research_figure", "Choose a supported research view to pin.")
    caption = options.get("caption", "")
    if not isinstance(caption, str) or len(caption) > 2000:
        raise WispError("invalid_research_figure", "A caption supports at most 2000 characters.")
    runs, queries, passages = experiment.get("runs", []), experiment.get("queries", []), experiment.get("passages", [])
    run_index = _index(options.get("run_index", 0), len(runs), "model")
    run = runs[run_index]
    requested_queries = options.get("query_indices", list(range(min(2 if kind == "compass" else 8, len(queries)))))
    if not isinstance(requested_queries, list) or not requested_queries or len(requested_queries) > 8:
        raise WispError("invalid_research_figure", "Choose one to eight query rows.")
    query_indices = list(dict.fromkeys(_index(q, len(queries), "query") for q in requested_queries))
    if kind in {"ribbon", "disagreement", "telescope"}:
        query_indices = query_indices[:1]
    q, scores = query_indices[0], run.get("scores", [])
    selected = options.get("selected_passage_ids", [])
    if not isinstance(selected, list) or any(not isinstance(pid, str) for pid in selected):
        raise WispError("invalid_research_figure", "Selected passages must use their saved identities.")
    selected = list(dict.fromkeys(selected))[:MAX_PRINT_POINTS]
    view_settings = options.get("settings", {})
    if not isinstance(view_settings, dict):
        raise WispError("invalid_research_figure", "Saved view settings must be an object.")
    filter_field = view_settings.get("filter_field", options.get("filter_field", "book"))
    filter_value = view_settings.get("filter_value", options.get("filter_value", ""))
    if not isinstance(filter_field, str) or not isinstance(filter_value, str):
        raise WispError("invalid_research_figure", "A plot filter requires a field and text.")
    notes: list[str] = []
    indexes = _print_indices(passages, MAX_PRINT_POINTS, selected)

    def value(query: int, index: int) -> float | None:
        return _number(scores[query][index]) if query < len(scores) and index < len(scores[query]) else None

    if kind in {"compass", "constellation"}:
        points = []
        if kind == "compass":
            if len(query_indices) < 2:
                raise WispError("invalid_research_figure", "The compass needs two submitted query rows.")
            for i in indexes:
                x, y = value(q, i), value(query_indices[1], i)
                if x is not None and y is not None:
                    points.append({"passage_id": passages[i]["passage_id"], "x": x, "y": y})
            data = {"points": points, "x_label": f"Q{q + 1} cosine", "y_label": f"Q{query_indices[1] + 1} cosine", "diagonal": True}
            notes.append("Each axis is a passage-query cosine in one model. Both may be high.")
        else:
            projection = run.get("projection", {})
            coordinates = projection.get("coordinates", [])
            dimensions = options.get("dimensions", 2)
            if dimensions not in (2, 3):
                raise WispError("invalid_research_figure", "Choose a 2D or 3D constellation.")
            yaw, pitch = _number(options.get("yaw", 0.0)), _number(options.get("pitch", 0.0))
            if yaw is None or pitch is None:
                raise WispError("invalid_research_figure", "The saved camera needs finite orbit angles.")
            for i in indexes:
                point = coordinates[i] if i < len(coordinates) else None
                if point is None or len(point) < dimensions:
                    continue
                xyz = [_number(coordinate) for coordinate in point[:dimensions]]
                if any(coordinate is None for coordinate in xyz):
                    continue
                x, y = xyz[:2]
                if dimensions == 3:
                    z = xyz[2]
                    x, z = x * math.cos(yaw) + z * math.sin(yaw), -x * math.sin(yaw) + z * math.cos(yaw)
                    y = y * math.cos(pitch) - z * math.sin(pitch)
                points.append({"passage_id": passages[i]["passage_id"], "x": x, "y": y})
            data = {"points": points, "x_label": "PC1" if dimensions == 2 else "Orbit horizontal",
                    "y_label": "PC2" if dimensions == 2 else "Orbit vertical", "diagonal": False,
                    "projection": deepcopy(projection), "camera": {"dimensions": dimensions, "yaw": yaw, "pitch": pitch}}
            data["projection"].pop("coordinates", None)
            notes.append("PCA is an approximate view of passages, not semantic axes. Distances can distort original-vector neighbors.")
            if dimensions == 3:
                notes.append("Static orthographic view of the saved 3D orbit; the private pin records the camera.")
        data["selected_passage_ids"] = selected
        by_id = {passage["passage_id"]: passage for passage in passages}
        for point in points:
            passage = by_id[point["passage_id"]]
            metadata_value = passage.get("title", "") if filter_field == "book" else passage.get("metadata", {}).get(filter_field, "")
            point["dimmed"] = bool(filter_value and filter_value.casefold() not in str(metadata_value).casefold())
        notes.append("Print fits the frozen full extent; orange marks are selected, gray marks are dimmed. Interactive camera and metadata-color settings remain in the private pin.")
        notes.append(f"Printed {len(points)} marks from {len(passages)} saved plot passages; selected identities first, then evenly spaced source-order subset if over {MAX_PRINT_POINTS}.")
    elif kind == "heatmap":
        columns = _print_indices(passages, 32, selected)
        data = {"passage_ids": [passages[i]["passage_id"] for i in columns],
                "rows": [{"query_index": row, "values": [value(row, i) for i in columns]} for row in query_indices]}
        notes.append(f"Cosine heatmap; columns are stable passage IDs. Gray crosses mean unavailable, never zero. Printed {len(columns)} of {len(passages)} saved columns.")
    elif kind == "ribbon":
        ribbons = [r for r in run.get("ribbons", []) if r.get("query_index") == q]
        if "book_id" in options:
            ribbons = [r for r in ribbons if r.get("book_id") == options["book_id"]]
        if not ribbons:
            raise WispError("invalid_research_figure", "This query has no scored book ribbon.")
        ribbon = deepcopy(ribbons[0])
        if len(ribbon.get("bins", [])) > 256:
            raise WispError("invalid_research_figure", "A printed ribbon supports at most 256 aggregate bins.")
        for bin_ in ribbon.get("bins", []):
            for key in ("start_order", "end_order", "min", "mean", "max"):
                _number(bin_.get(key))
        data = {"ribbon": ribbon, "x_label": "Source reading order", "y_label": f"Q{q + 1} cosine"}
        notes.append(f"Book: {ribbon.get('title', '')}. All {ribbon.get('total_count', 0)} scored passages contribute to the shown bins; ranges show min-max, dots show means.")
    elif kind == "disagreement":
        disagreement = experiment.get("disagreement", {})
        rows = disagreement.get("queries", [])
        if not disagreement.get("available") or q >= len(rows):
            raise WispError("invalid_research_figure", "A disagreement figure needs two source-matched model runs.")
        comparison = deepcopy(rows[q])
        items = comparison.pop("items", [])
        data = {"comparison": comparison, "items": items[:24], "total_items": len(items)}
        notes.append(f"Rank comparison only; raw scores across models are not calibrated. {len(data['items'])} of {len(items)} union passages shown. A cross below k means outside cutoff.")
        notes.append(f"Overlap at k: {comparison.get('overlap_at_k', 'unavailable')}; Jaccard: {comparison.get('jaccard', 'unavailable')}. Exact rank pairs and passage IDs remain in the private figure pin.")
    elif kind == "telescope":
        context = options.get("telescope")
        if not isinstance(context, dict) or not context.get("versions"):
            raise WispError("invalid_research_figure", "Select a saved measured context before pinning it.")
        data = {"context": deepcopy(context)}
        notes.append("Context versions are separately embedded exact source boundaries, measured against a fixed reference. Bars show relevance, not animated movement.")
        for index, version in enumerate(context["versions"], 1):
            notes.append(f"Context {index}: {version.get('label', version.get('kind', ''))}; cosine={version.get('score', version.get('similarity', 'unavailable'))}.")
            for segment in version.get("segments", []):
                notes.append(f"Boundary: paragraph {segment.get('paragraph_id', 'unavailable')}, [{segment.get('start', '?')}, {segment.get('end', '?')}).")
    else:
        trail = options.get("trail")
        if isinstance(trail, dict) and trail.get("rows") and not trail.get("steps"):
            trail = deepcopy(trail)
            occurrence = options.get("occurrence", trail["rows"][0].get("occurrence"))
            row = next((item for item in trail["rows"] if item.get("occurrence") == occurrence), None)
            if row is None:
                raise WispError("invalid_research_figure", "Choose an available saved composition occurrence.")
            available = row.get("history_status") == "available"
            trail["selected_occurrence"] = occurrence
            trail["steps"] = [
                {"kind": "source", "label": "Source passage" if available else "Source history unavailable"},
                {"kind": "retrieval", "label": "Verified machine retrieval" if available else "Query history unavailable"},
                {"kind": "nlp", "label": "Observed NLP candidate" if available else "Candidate history unavailable"},
                {"kind": "human_choice", "label": ("Saved human selection: " if row.get("candidate") else "Saved composition text: ") + str(row.get("selected_text", ""))},
                {"kind": "composition", "label": "Saved composition occurrence " + str(occurrence)},
            ]
        if not isinstance(trail, dict) or not trail.get("steps"):
            raise WispError("invalid_research_figure", "Select an authoritative saved composition trail before pinning it.")
        data = {"trail": deepcopy(trail)}
        notes.append("Retrieval, NLP extraction and human choice are distinct steps. Missing historical links remain unavailable.")
        notes.append("The host experiment is not evidence for these choices. Only each saved occurrence's verified historical retrieval can supply its query.")
        for row in trail.get("rows", []):
            for retrieval in row.get("retrievals", []):
                notes.append(f"Historical retrieval: {retrieval.get('retrieval_id', 'unavailable')}; probe: {retrieval.get('probe', '')}")
        for index, step in enumerate(trail["steps"], 1):
            notes.append(f"Step {index}: {step.get('label', step.get('kind', 'Unavailable'))}.")
    evidence_runs = experiment.get("evidence", {}).get("runs", runs)
    evidence_passages = {p["passage_id"]: p for r in evidence_runs for p in r.get("passages", [])}
    printed_ids = set(data.get("passage_ids", []))
    printed_ids.update(p["passage_id"] for p in data.get("points", []))
    printed_ids.update(p["passage_id"] for p in data.get("items", []))
    printed_ids.update(b["passage_id"] for b in data.get("ribbon", {}).get("bins", []) if "passage_id" in b)
    if data.get("context", {}).get("passage_id"):
        printed_ids.add(data["context"]["passage_id"])
    source_pins = []
    for passage in passages:
        if passage["passage_id"] not in printed_ids:
            continue
        source = evidence_passages.get(passage["passage_id"], passage)
        pin = {key: deepcopy(source[key]) for key in ("passage_id", "book_id", "source_id", "section_id", "source_order", "paragraph_id", "chunk_id", "source", "start", "end", "content_sha256") if key in source}
        if isinstance(source.get("text"), str):
            pin["text_sha256"] = hashlib.sha256(source["text"].encode("utf-8")).hexdigest()
        source_pins.append(pin)
    provenance = {"experiment_settings": deepcopy(experiment.get("settings", {})), "queries": deepcopy(queries),
                  "models": [deepcopy(item.get("model", {})) for item in runs], "sampling": deepcopy(experiment.get("sampling", {})),
                  "collection": deepcopy(experiment.get("collection", experiment.get("collections", {}))),
                  "indexes": [{key: deepcopy(r[key]) for key in ("book_ids", "books", "collection", "indexes", "index_snapshots", "passage_count") if key in r} for r in evidence_runs],
                  "passages": source_pins}
    if experiment.get("sampling", {}).get("label"):
        notes.append(str(experiment["sampling"]["label"]))
    figure = {"schema_version": 1, "kind": kind, "title": TITLES[kind], "caption": caption,
              "experiment_id": experiment["experiment_id"], "experiment_sha256": experiment.get("experiment_sha256", ""),
              "settings": {"run_index": run_index, "query_indices": query_indices, "view": deepcopy(view_settings)}, "provenance": provenance, "data": data, "notes": notes}
    digest = hashlib.sha256(_encoded(figure)).hexdigest()
    figure["figure_sha256"], figure["figure_id"] = digest, "figure-" + digest[:32]
    return validate_figure(figure)


def validate_figure(figure: Any) -> dict[str, Any]:
    if not isinstance(figure, dict) or figure.get("schema_version") != 1 or figure.get("kind") not in KINDS:
        raise WispError("invalid_research_figure", "This frozen research figure format is unsupported.")
    if len(_encoded(figure)) > MAX_FIGURE_BYTES:
        raise WispError("research_figure_too_large", "A frozen research figure exceeds the 2 MB limit.")
    base = {key: value for key, value in figure.items() if key not in {"figure_id", "figure_sha256"}}
    digest = hashlib.sha256(_encoded(base)).hexdigest()
    if figure.get("figure_sha256") != digest or figure.get("figure_id") != "figure-" + digest[:32]:
        raise WispError("research_figure_corrupt", "The pinned figure failed its integrity check.", status_code=409)
    return deepcopy(figure)


def figure_pages(figure: dict[str, Any], *, font: Any, font_name: str, width: float,
                 height: float, margin: float, validate_display: Any) -> list[dict[str, Any]]:
    """Wrap prose notes deliberately; exact poem lineation never enters here."""
    from reportlab.pdfbase import pdfmetrics
    notes = [figure["caption"]] if figure["caption"] else []
    notes.extend(figure["notes"])
    if figure["kind"] != "trail":
        settings = figure["provenance"]["experiment_settings"]
        notes.append(f"Retrieval: {settings.get('retrieval_mode', 'unavailable')}; k={settings.get('top_k', 'unavailable')}.")
        for index in figure["settings"]["query_indices"]:
            notes.append(f"Q{index + 1}: {figure['provenance']['queries'][index].get('text', '')}")
        models = figure["provenance"]["models"]
        if figure["kind"] != "disagreement":
            models = [models[figure["settings"]["run_index"]]]
        for model in models:
            notes.append(f"Model: {model.get('name', model.get('model', 'unavailable'))}; dimensions={model.get('dimension', 'unavailable')}.")
    notes.extend([("Host experiment: " if figure["kind"] == "trail" else "Frozen experiment: ") + figure["experiment_id"], "Figure fingerprint (prefix): " + figure["figure_sha256"][:16],
                  "Exact settings and identities: private manifest.json."])
    lines: list[str] = []
    for paragraph in notes:
        for raw in paragraph.splitlines() or [""]:
            checked = validate_display(raw, font, poem_number=0, line_number=0)
            remaining = checked
            while remaining:
                limit = len(remaining)
                while limit and pdfmetrics.stringWidth(remaining[:limit], font_name, 7) > width - 2 * margin:
                    limit -= 1
                if not limit:
                    raise WispError("publication_figure_overflow", "This page cannot fit figure notes.")
                if limit < len(remaining) and " " in remaining[:limit]:
                    limit = remaining.rfind(" ", 0, limit) + 1
                lines.append(remaining[:limit].rstrip())
                remaining = remaining[limit:]
            if not checked:
                lines.append("")
        if paragraph == figure["caption"] or paragraph == figure["notes"][-1]:
            lines.append("")
    chart_height = min(230.0, height * .40)
    first_top = height - margin - 60 - chart_height - 28
    first_capacity = max(1, int((first_top - 42) / 10))
    continued_capacity = max(1, int((height - 2 * margin - 50) / 10))
    pages = [{"kind": "research_figure", "figure_id": figure["figure_id"], "continued": False,
              "notes": lines[:first_capacity], "chart_height": chart_height}]
    for start in range(first_capacity, len(lines), continued_capacity):
        pages.append({"kind": "research_figure", "figure_id": figure["figure_id"], "continued": True,
                      "notes": lines[start:start + continued_capacity], "chart_height": chart_height})
    return pages


def draw_figure(canvas: Any, figure: dict[str, Any], page: dict[str, Any], *, width: float,
                height: float, margin: float, font_name: str, number: int) -> None:
    canvas.saveState()
    canvas.setFillColorRGB(5 / 255, 5 / 255, 5 / 255)
    canvas.setFont(font_name, 8)
    canvas.drawString(margin, height - margin, f"RESEARCH {number:02d}" + (" / NOTES" if page["continued"] else ""))
    canvas.line(margin, height - margin - 9, width - margin, height - margin - 9)
    canvas.setFont(font_name, 10)
    canvas.drawString(margin, height - margin - 28, figure["title"])
    top = height - margin - 48
    if not page["continued"]:
        x, y = margin + 34, top - page["chart_height"]
        _draw_chart(canvas, figure, x, y, width - 2 * margin - 42, page["chart_height"], font_name)
        top = y - 40
    else:
        top -= 6
    canvas.setFillColorRGB(5 / 255, 5 / 255, 5 / 255)
    canvas.setFont(font_name, 7)
    for line in page["notes"]:
        canvas.drawString(margin, top, line)
        top -= 10
    canvas.restoreState()


def _draw_chart(canvas: Any, figure: dict[str, Any], x: float, y: float,
                width: float, height: float, font_name: str) -> None:
    kind, data = figure["kind"], figure["data"]
    black, orange = (5 / 255,) * 3, (229 / 255, 87 / 255, 21 / 255)
    canvas.setLineWidth(.5)
    canvas.setStrokeColorRGB(*black)
    canvas.rect(x, y, width, height, stroke=1, fill=0)
    canvas.setFont(font_name, 6)

    def axes(xlabel: str, ylabel: str, low: float = -1, high: float = 1) -> None:
        canvas.drawCentredString(x + width / 2, y - 17, xlabel)
        canvas.saveState()
        canvas.translate(x - 29, y + height / 2)
        canvas.rotate(90)
        canvas.drawCentredString(0, 0, ylabel)
        canvas.restoreState()
        for fraction in (0.0, .5, 1.0):
            canvas.drawRightString(x - 3, y + fraction * height - 2, f"{low + fraction * (high - low):.2f}")

    if kind in {"compass", "constellation"}:
        points = data["points"]
        if kind == "compass":
            xmin, xmax, ymin, ymax = -1.0, 1.0, -1.0, 1.0
        else:
            xmin, xmax = min((p["x"] for p in points), default=-1), max((p["x"] for p in points), default=1)
            ymin, ymax = min((p["y"] for p in points), default=-1), max((p["y"] for p in points), default=1)
            if xmin == xmax:
                xmin, xmax = xmin - 1, xmax + 1
            if ymin == ymax:
                ymin, ymax = ymin - 1, ymax + 1
            padding_x, padding_y = (xmax - xmin) * .04, (ymax - ymin) * .04
            xmin, xmax, ymin, ymax = xmin - padding_x, xmax + padding_x, ymin - padding_y, ymax + padding_y
        axes(data["x_label"], data["y_label"], ymin, ymax)
        canvas.drawString(x, y - 8, f"{xmin:.2g}")
        canvas.drawRightString(x + width, y - 8, f"{xmax:.2g}")
        canvas.saveState()
        path = canvas.beginPath()
        path.rect(x, y, width, height)
        canvas.clipPath(path, stroke=0, fill=0)
        if data.get("diagonal"):
            canvas.setStrokeColorRGB(.65, .65, .65)
            canvas.setDash(2, 2)
            canvas.line(x, y, x + width, y + height)
            canvas.setDash()
        selected = set(data.get("selected_passage_ids", []))
        for point in sorted(points, key=lambda p: p["passage_id"] in selected):
            canvas.setFillColorRGB(*((.78, .78, .78) if point.get("dimmed") else orange if point["passage_id"] in selected else black))
            canvas.circle(x + (point["x"] - xmin) / (xmax - xmin) * width,
                          y + (point["y"] - ymin) / (ymax - ymin) * height,
                          2.6 if point["passage_id"] in selected else 1.2, stroke=0, fill=1)
        canvas.restoreState()
    elif kind == "heatmap":
        columns, rows = data["passage_ids"], data["rows"]
        if columns:
            cell_w, cell_h = width / len(columns), height / len(rows)
            for row_i, row in enumerate(rows):
                canvas.setFillColorRGB(*black)
                canvas.drawRightString(x - 3, y + height - (row_i + .5) * cell_h - 2, f"Q{row['query_index'] + 1}")
                for col_i, score in enumerate(row["values"]):
                    cx, cy = x + col_i * cell_w, y + height - (row_i + 1) * cell_h
                    intensity = 0 if score is None else max(0, min(1, (score + 1) / 2))
                    canvas.setFillColorRGB(*((.82, .82, .82) if score is None else tuple(1 - intensity * (1 - c) for c in orange)))
                    canvas.rect(cx + .2, cy + .2, cell_w - .4, cell_h - .4, stroke=0, fill=1)
                    if score is None:
                        canvas.setStrokeColorRGB(.4, .4, .4)
                        canvas.line(cx, cy, cx + cell_w, cy + cell_h)
            canvas.setFillColorRGB(*black)
            canvas.drawCentredString(x + width / 2, y - 13, "Stable passage columns / cosine -1 to +1")
    elif kind == "ribbon":
        bins = data["ribbon"].get("bins", [])
        axes(data["x_label"], data["y_label"])
        maximum, minimum = max((b["end_order"] for b in bins), default=1), min((b["start_order"] for b in bins), default=0)
        for bin_ in bins:
            bx = x + ((bin_["start_order"] + bin_["end_order"]) / 2 - minimum) / max(1, maximum - minimum) * width
            canvas.setStrokeColorRGB(*orange)
            canvas.line(bx, y + (bin_["min"] + 1) / 2 * height, bx, y + (bin_["max"] + 1) / 2 * height)
            canvas.setFillColorRGB(*black)
            canvas.circle(bx, y + (bin_["mean"] + 1) / 2 * height, 1.5, stroke=0, fill=1)
        canvas.drawString(x, y - 8, str(minimum))
        canvas.drawRightString(x + width, y - 8, str(maximum))
    elif kind == "disagreement":
        k = figure["provenance"]["experiment_settings"].get("top_k", 5)
        canvas.drawString(x + 5, y + height - 10, "MODEL A")
        canvas.drawRightString(x + width - 5, y + height - 10, "MODEL B")
        for item in data["items"]:
            a, b = item.get("rank_a"), item.get("rank_b")
            a = a if isinstance(a, int) and a <= k else None
            b = b if isinstance(b, int) and b <= k else None
            ay = y + height - 24 - ((a or k + 1) - 1) / max(1, k) * (height - 34)
            by = y + height - 24 - ((b or k + 1) - 1) / max(1, k) * (height - 34)
            canvas.setStrokeColorRGB(*(black if a and b else orange))
            canvas.line(x + 13, ay, x + width - 13, by)
            for px, py, rank in ((x + 13, ay, a), (x + width - 13, by, b)):
                if rank is None:
                    canvas.line(px - 2, py - 2, px + 2, py + 2)
                    canvas.line(px - 2, py + 2, px + 2, py - 2)
                else:
                    canvas.setFillColorRGB(*black)
                    canvas.circle(px, py, 1.5, stroke=0, fill=1)
        canvas.drawCentredString(x + width / 2, y - 13, f"Ranks 1-{k}; cross = outside cutoff")
    elif kind == "telescope":
        versions = data["context"]["versions"][:8]
        for i, version in enumerate(versions):
            score = _number(version.get("score", version.get("similarity")))
            by = y + height - 20 - i * (height - 20) / max(1, len(versions))
            label = f"Context {i + 1}"
            canvas.setFillColorRGB(*black)
            canvas.drawString(x + 4, by + 5, label)
            if score is not None:
                canvas.setFillColorRGB(*orange)
                canvas.rect(x + 4, by - 5, (width - 8) * (score + 1) / 2, 5, stroke=0, fill=1)
        canvas.setFillColorRGB(*black)
        canvas.drawCentredString(x + width / 2, y - 13, "Measured cosine -1 to +1")
    else:
        steps = data["trail"]["steps"][:8]
        step_gap = (height - 18) / max(1, len(steps))
        if steps:
            canvas.setStrokeColorRGB(.65, .65, .65)
            canvas.line(x + 9, y + height - 20, x + 9, y + height - 20 - (len(steps) - 1) * step_gap)
        for i, step in enumerate(steps):
            by = y + height - 20 - i * step_gap
            canvas.setFillColorRGB(*(orange if step.get("kind") == "human_choice" else black))
            canvas.circle(x + 9, by, 2.5, stroke=0, fill=1)
            canvas.setFillColorRGB(*black)
            labels = {"source": "Source passage", "retrieval": "Machine retrieval", "nlp": "Observed NLP candidate",
                      "human_choice": "Saved human choice", "composition": "Composition occurrence"}
            label = labels.get(step.get("kind"), f"Step {i + 1}")
            if "unavailable" in str(step.get("label", "")).casefold():
                label = {"source": "Source unavailable", "retrieval": "Query unavailable", "nlp": "NLP history unavailable"}.get(step.get("kind"), label)
            canvas.drawString(x + 18, by - 2, label)
