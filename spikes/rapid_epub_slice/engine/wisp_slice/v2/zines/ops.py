"""Draw operations (text, rect, line, circle) for the imposition marks, and the one routine that draws them."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .house import COLORS


@dataclass
class TextOp:
    x: float
    y: float                    # baseline, points from the bottom of the page
    text: str
    face: str
    size: float
    color: str = COLORS["text"]
    align: str = "l"            # l | r | c
    role: str = ""


@dataclass
class RectOp:
    x: float
    y: float
    w: float
    h: float
    fill: str | None = None
    stroke: str | None = None
    lw: float = 0.0
    radius: float = 0.0
    role: str = ""


@dataclass
class LineOp:
    x1: float
    y1: float
    x2: float
    y2: float
    lw: float = 0.5
    color: str = COLORS["ink"]
    dash: tuple[float, float] | None = None
    role: str = ""


@dataclass
class CircleOp:
    cx: float
    cy: float
    r: float
    fill: str | None = None
    stroke: str | None = None
    lw: float = 0.0
    role: str = ""


def _color(canvas, value: str, fill: bool = True) -> None:
    from reportlab.lib.colors import HexColor
    (canvas.setFillColor if fill else canvas.setStrokeColor)(HexColor(value))


def draw_ops(canvas, ops: list[Any]) -> None:
    """Draw ops in the canvas's current coordinate system (origin = page bottom-left)."""
    for op in ops:
        if isinstance(op, RectOp):
            canvas.saveState()
            if op.fill:
                _color(canvas, op.fill)
            if op.stroke:
                _color(canvas, op.stroke, fill=False)
                canvas.setLineWidth(op.lw)
            if op.radius > 0:
                canvas.roundRect(op.x, op.y, op.w, op.h, op.radius, stroke=1 if op.stroke else 0, fill=1 if op.fill else 0)
            else:
                canvas.rect(op.x, op.y, op.w, op.h, stroke=1 if op.stroke else 0, fill=1 if op.fill else 0)
            canvas.restoreState()
        elif isinstance(op, LineOp):
            canvas.saveState()
            _color(canvas, op.color, fill=False)
            canvas.setLineWidth(op.lw)
            canvas.setLineCap(0)
            if op.dash:
                canvas.setDash(op.dash[0], op.dash[1])
            canvas.line(op.x1, op.y1, op.x2, op.y2)
            canvas.restoreState()
        elif isinstance(op, CircleOp):
            canvas.saveState()
            if op.fill:
                _color(canvas, op.fill)
            if op.stroke:
                _color(canvas, op.stroke, fill=False)
                canvas.setLineWidth(op.lw)
            canvas.circle(op.cx, op.cy, op.r, stroke=1 if op.stroke else 0, fill=1 if op.fill else 0)
            canvas.restoreState()
        elif isinstance(op, TextOp):
            canvas.saveState()
            _color(canvas, op.color)
            canvas.setFont(op.face, op.size)
            {"l": canvas.drawString, "r": canvas.drawRightString, "c": canvas.drawCentredString}[op.align](op.x, op.y, op.text)
            canvas.restoreState()
