"""OpenAPI models for the drift meter (R11 package 3C). Same conventions as schemas.py."""
from __future__ import annotations

from typing import Any, Optional

from .schemas import In, Int, J, Out, Steer


class DriftIn(In):
    steer: Optional[Steer] = None
    expected_revision: Optional[Int] = None


class DriftNoise(Out):
    mean: float
    sd: float
    trials: int
    low: float
    high: float


class DriftMover(Out):
    char_start: int
    char_end: int
    before: str
    after: str
    pos: str
    effect: float
    units: float


class DriftOut(Out):
    variant_id: str
    revision: int
    status: J({"type": "string", "enum": ["none", "computing", "ready", "failed"]})
    swaps: int
    threshold: float
    theme: Optional[dict[str, Any]] = None
    words: Optional[int] = None
    long: Optional[bool] = None
    progress: Optional[dict[str, int]] = None
    error: Optional[dict[str, Any]] = None
    delta: Optional[float] = None
    units: Optional[float] = None
    verdict: Optional[J({"type": "string", "enum": ["toward", "away", "none"]})] = None
    noise: Optional[DriftNoise] = None
    movers: Optional[list[DriftMover]] = None
    measured: Optional[int] = None
    seconds: Optional[float] = None
