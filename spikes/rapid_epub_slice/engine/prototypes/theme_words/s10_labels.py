"""Step 10 (for 3B, saved labels): how reliably does a label learned from a few ticked passages, or from book tags, score OTHER books' passages?
Two labels defined by author (a stand-in for a subgenre tag on books):
  planetary romance : Burroughs, Brackett, Bradley books   | near-future tech : Doctorow and Rucker books
Books are split into training and held-out halves (10 random splits). A label is learned from k example passages per side taken from the training books
(k = 3 ... 100) or from ALL passages of the training books (the 'book tag' route), then used to score every passage of the held-out books.
Reported: AUC for 'passage from a held-out book with the tag' versus 'passage from a held-out book without it' (0.5 = chance).
Methods: centroid difference (mean of positives minus mean of negatives, cosine) and logistic regression on the 768 numbers.
Not every passage of a tagged book shows the tag, so a perfect AUC is not possible; the numbers say how far a tag carries from books to passages."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from sklearn.linear_model import LogisticRegression
from common import Library, table

L = Library()
src = np.array(L.source_ids)
by_author = {}
for s in L.source_order:
    for a in L.authors.get(s, []):
        by_author.setdefault(a, []).append(s)
LABELS = {"planetary romance (Burroughs, Brackett, Bradley)": [s for a in ("Edgar Rice Burroughs", "Leigh Brackett", "Marion Zimmer Bradley") for s in by_author.get(a, [])],
          "near-future tech (Doctorow, Rucker)": [s for a in ("Cory Doctorow", "Rudy Rucker") for s in by_author.get(a, [])]}
def auc_of(score, y):
    from scipy.stats import rankdata
    r = rankdata(score); n1 = y.sum(); n0 = len(y) - n1
    return float((r[y == 1].sum() - n1 * (n1 + 1) / 2) / (n1 * n0))
rng = np.random.default_rng(4)
X = L.matrix
for name, pos_books in LABELS.items():
    print(f"\n### {name}: {len(pos_books)} tagged books ({', '.join(L.titles[s][:22] for s in pos_books)}); {int(np.isin(src, pos_books).sum())} tagged passages")
    neg_books = [s for s in L.source_order if s not in pos_books]
    rows = []
    for k in (3, 5, 10, 25, 100, "all"):
        res = {"centroid": [], "logistic": []}
        for _ in range(10):
            pb = list(rng.permutation(pos_books)); nb = list(rng.permutation(neg_books))
            tp, hp = pb[:len(pb) // 2], pb[len(pb) // 2:]; tn, hn = nb[:len(nb) // 2], nb[len(nb) // 2:]
            ptr, ntr = np.flatnonzero(np.isin(src, tp)), np.flatnonzero(np.isin(src, tn))
            if k != "all":
                ptr, ntr = rng.choice(ptr, k, replace=False), rng.choice(ntr, k, replace=False)
            te_p, te_n = np.flatnonzero(np.isin(src, hp)), np.flatnonzero(np.isin(src, hn))
            te = np.concatenate([te_p, te_n]); y = np.concatenate([np.ones(len(te_p)), np.zeros(len(te_n))]).astype(int)
            d = X[ptr].mean(0) - X[ntr].mean(0)
            res["centroid"].append(auc_of(X[te] @ d, y))
            Xtr = np.concatenate([X[ptr], X[ntr]]); ytr = np.concatenate([np.ones(len(ptr)), np.zeros(len(ntr))])
            if k == "all" and len(ptr) + len(ntr) > 6000:       # keep the fit quick
                sel = rng.choice(len(ytr), 6000, replace=False); Xtr, ytr = Xtr[sel], ytr[sel]
            clf = LogisticRegression(C=1.0, max_iter=300).fit(Xtr, ytr)
            res["logistic"].append(auc_of(clf.decision_function(X[te]), y))
        rows.append([k, f"{np.mean(res['centroid']):.3f} (+-{np.std(res['centroid']):.3f})", f"{np.mean(res['logistic']):.3f} (+-{np.std(res['logistic']):.3f})"])
    print(table(rows, ["examples per side (k)", "centroid difference: held-out AUC", "logistic regression: held-out AUC"]))
