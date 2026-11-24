"""Theme scoring helpers: anchors, raw / calibrated closeness, seed word lists used as a sanity check.

Everything works on L2-normalised vectors, so closeness = cosine = dot product."""
from __future__ import annotations

import pickle
import numpy as np
from common import Embedder, Library, CACHE, DOC, QRY, rbo, jaccard

# Hand-picked sanity lists (the prototype author's judgement, not ground truth). Words missing from the library are dropped.
SCI_SEED = """laser robot android spaceship starship planet galaxy rocket alien atom radiation radium electron telepathy hyperspace
cyborg microscope antigravity spacecraft asteroid comet planets orbit electricity generator voltage reactor ray rays
meteor martian lunar telescope nebula spectrum laboratory experiment machinery cylinder apparatus gravity oxygen
interplanetary extraterrestrial mutation clone computer circuit transmitter signal atomic uranium vacuum projectile
airlock fusion neutron plasma hologram teleport""".split()
PLAIN_SEED = """kitchen garden apple mother marriage horse tea church village daughter breakfast wedding meadow candle bread letter
dinner shepherd orchard cottage umbrella carriage bonnet pudding puppy blanket ribbon farmhouse spinster curate vicar
parlour chimney hedge pasture kettle apron cabbage cousin neighbour sparrow lullaby bedroom fireplace pony""".split()

THEME_WORDINGS = {
    "science fiction": "science fiction",
    "sci-fi": "sci-fi",
    "speculative fiction": "speculative fiction",
    "future tech sentence": "a story set in the future with advanced technology",
}
CONTRAST = ["realist literary fiction", "a story about ordinary everyday life", "a pastoral nature poem", "a historical romance novel"]
# invented example passages (written for this prototype; not from any book): a user pasting passages as examples
EXAMPLE_SCI = [
    "The airlock cycled and the pilot floated into the cabin of the starship, checking the reactor readouts while the planet turned below.",
    "The robot's circuits hummed; its metal hand adjusted the dial of the transmitter and a pale ray of light swept the laboratory.",
    "They had cloned the specimen in the chamber, and the machine recorded each mutation as the radiation count climbed.",
    "Beyond the asteroid belt the expedition's rocket drifted, its engines silent, the computer plotting a course to the alien world.",
    "The inventor tightened the last coil of his apparatus; with a crackle of electricity the time machine began to glow.",
    "Telepathic signals crossed the void between the colony ships, and the android translated what the aliens said.",
]
EXAMPLE_PLAIN = [
    "She poured the tea and set the bread on the kitchen table while her mother mended a ribbon by the fireplace.",
    "The vicar walked down the village lane past the orchard, and the sparrows scattered from the hedge.",
    "On Sunday the family drove the carriage to church, and afterwards the cousins ate pudding in the parlour.",
    "The shepherd drove his sheep over the meadow at dawn, and a farmhouse candle was still burning in the window.",
    "He wrote her a long letter about the wedding, the garden, and how quiet the cottage was in winter.",
    "The old spinster lived by the river, tending her roses and a small grey cat.",
]


def load_vocab(variant: str = "doc"):
    V = pickle.load(open(CACHE / "vocab.pkl", "rb"))
    d = CACHE / "vocab_vec"
    M = np.load(d / f"{variant}.npy").astype(np.float32)
    idx = np.load(d / f"{variant}_idx.npy")
    return V, M, idx


def zs(x: np.ndarray) -> np.ndarray:
    return (x - x.mean()) / (x.std() + 1e-12)


def auc(score: np.ndarray, pos: np.ndarray, neg: np.ndarray) -> float:
    """Probability that a random seed-sci-fi word outranks a random plain word (Mann-Whitney)."""
    a, b = score[pos][:, None], score[neg][None, :]
    return float(((a > b).sum() + 0.5 * (a == b).sum()) / (a.size * b.shape[1]))


def anchor_vec(E: Embedder, phrases: list[str], prefix: str = QRY) -> np.ndarray:
    v = E.embed(phrases, prefix).mean(axis=0)
    return v / np.linalg.norm(v)


# A generic bank of themes, used to see how close each word is to "everything" (hubness) and to give each word a baseline.
# Deliberately broad, not sci-fi heavy; a mix of genres, domains, moods and settings.
GENERIC_BANK = """romance and courtship
a war between armies
cooking and food
religion and prayer
a sea voyage
medicine and illness
law and the courts
farming and the countryside
a ghost story
a detective investigating a murder
fantasy with magic and dragons
cowboys in the old west
ancient history
music and singing
sport and games
family life at home
friendship and loyalty
grief and death
money and trade
politics and government
school and education
a city street at night
a forest in autumn
weather and storms
animals and birds
the human body
clothing and fashion
a royal court
crime and punishment
travel by train
a love poem
a comedy of manners
poverty and hardship
travel and exploration
dreams and sleep
anger and violence
joy and celebration
loneliness and silence
a letter to a friend
work in a factory
shipwreck and survival
art and painting
a village market
the moon and the stars
mountains and rivers
secrets and lies
revenge
youth and old age
marriage and children
philosophy and reason
a hunting party
a pirate adventure
an old castle
a garden in spring
a battle at sea
lost treasure
a journey through the jungle
an election
newspapers and gossip
business and banking
the mind and madness
nature and wilderness
God and the soul
slavery and freedom
a duel
a trial by jury
a country house party
a fairy tale
a mother and her child
a long walk home
the sound of bells
a funeral
a sermon
an inventor in his workshop
history of an empire
a family quarrel
a feast
a thief in the night
a sailor's song
a doctor's visit
snow and winter
a wedding
the desert
the ocean
fire
gold and jewels
a lighthouse
a circus
a school for girls
the police
the army
a prison
the stage and the theatre
a library of old books
a seaside town
a boat on a river
the harvest
horses and riding
the poor and the rich
a murder trial
a scandal in high society
a shipboard romance
a mysterious stranger
the supernatural""".strip().splitlines()


def unit(x: np.ndarray) -> np.ndarray:
    return x / np.linalg.norm(x, axis=-1, keepdims=True)


class Scorer:
    """Scores any set of vectors X (rows, unit length) against an anchor, with the calibrations compared in step 2.

    ref_vectors: the vectors that define "the library's other words" (their mean and the generic bank); contrast: an anchor."""

    def __init__(self, ref_vectors: np.ndarray, bank: np.ndarray, contrast: np.ndarray) -> None:
        self.mu = ref_vectors.mean(axis=0)
        self.ref = ref_vectors
        self.bank, self.contrast = bank, contrast
        self.ref_raw_cache: dict[bytes, np.ndarray] = {}

    def raw(self, X, a): return X @ a

    def centred(self, X, a): return unit(X - self.mu) @ unit(a - self.mu)

    def contrast_diff(self, X, a): return X @ a - X @ self.contrast

    def hub_z(self, X, a):
        B = X @ self.bank.T
        return (X @ a - B.mean(1)) / (B.std(1) + 1e-9)

    def hub_contrast(self, X, a):
        """Per-word z over the generic bank, plus the z of the contrast difference: the combination used in the later steps."""
        rc = self.contrast_diff(self.ref, a)          # z against the reference words, so any set (words, phrases, passages) is on one scale
        return self.hub_z(X, a) + (self.contrast_diff(X, a) - rc.mean()) / (rc.std() + 1e-9)

    def method(self, name: str):
        return {"raw": self.raw, "centred": self.centred, "contrast": self.contrast_diff, "hub-z": self.hub_z,
                "hub-z+contrast": self.hub_contrast}[name]
