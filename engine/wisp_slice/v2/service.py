"""SpeculateService: owns the data root, database, embedders and domain modules."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from ..embeddings import MODEL_PROFILES, OllamaEmbedder
from ..pos import SpacyCandidateExtractor
from .archive_service import ProjectArchives
from .compose import Compose
from .db import Database, default_root
from .embedding import Embedding
from .keywords import Keywords
from .library import Library
from .observe import Observe
from .recents import Recents
from .search import Search
from .theme_words import ThemeWords
from .themes import Themes
from .zines import Zines


class SpeculateService:
    def __init__(self, root: Path | str | None = None, *, embedders: dict[str, Any] | None = None,
                 extractor: Any | None = None) -> None:
        self.root = Path(root) if root is not None else default_root()
        self.db = Database(self.root)
        try:
            if embedders is None:
                embedders = {}
                for profile in MODEL_PROFILES.values():
                    embedders[profile.name] = OllamaEmbedder(profile=profile)
            self.embedders = embedders
            self.extractor = extractor or SpacyCandidateExtractor()
            self.library = Library(self.db)
            self.embedding = Embedding(self.db, self.library, self.embedders, self.extractor)
            self.observe = Observe(self.db, self.embedding, self.extractor)
            self.keywords = Keywords(self.db, self.embedding, self.observe)
            self.observe.keywords = self.keywords     # Compose's swap words: most distinctive to the group first
            self.compose = Compose(self.db, self.library, self.observe, self.extractor)
            self.compose.service = self          # steering (3C) reaches the themes and labels through it
            self.zines = Zines(self.db, self.compose, self.observe, self.root)
            self.recents = Recents(self.db)
            self.search = Search(self.db, self.library, self.embedding, self.observe)
            self.archives = ProjectArchives(self)
            self.themes = Themes(self.db, self.embedding, self.root)
            self.theme_words = ThemeWords(self.themes, self.embedding)
        except BaseException:
            self.db.close()
            raise

    def sync_collection(self, collection_id: str) -> None:
        self.embedding.sync_removed_flags(collection_id)

    def wait_idle(self, timeout: float = 30.0) -> bool:
        return (self.embedding.runner.wait_idle(timeout) and self.archives.jobs.wait_idle(timeout)
                and self.themes.jobs.wait_idle(timeout))

    def close(self) -> None:
        self.themes.close()
        self.archives.close()
        self.embedding.runner.close()
        self.db.close()
