"""Track speaker identities across audio chunks via voice embeddings."""

from __future__ import annotations

import numpy as np


class SpeakerRegistry:
    """Assign stable speaker names using cosine similarity on voice embeddings."""

    def __init__(self, prefix: str = "Speaker", threshold: float = 0.82) -> None:
        self.prefix = prefix
        self.threshold = threshold
        self._profiles: list[tuple[str, np.ndarray]] = []
        self._counter = 0

    def reset(self) -> None:
        self._profiles.clear()
        self._counter = 0

    def assign(self, embedding: np.ndarray | None) -> str:
        if embedding is None or embedding.size == 0:
            self._counter += 1
            return f"{self.prefix} {self._counter}"

        embedding = embedding.astype(np.float32)
        norm = np.linalg.norm(embedding)
        if norm < 1e-6:
            self._counter += 1
            return f"{self.prefix} {self._counter}"
        embedding = embedding / norm

        best_name = ""
        best_score = -1.0
        best_idx = -1
        for idx, (name, profile) in enumerate(self._profiles):
            score = float(np.dot(embedding, profile))
            if score > best_score:
                best_score = score
                best_name = name
                best_idx = idx

        if best_score >= self.threshold and best_idx >= 0:
            old = self._profiles[best_idx][1]
            updated = old * 0.7 + embedding * 0.3
            updated_norm = np.linalg.norm(updated)
            if updated_norm > 1e-6:
                updated = updated / updated_norm
            self._profiles[best_idx] = (best_name, updated)
            return best_name

        self._counter += 1
        name = f"{self.prefix} {self._counter}"
        self._profiles.append((name, embedding))
        return name
