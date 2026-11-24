import { Tooltip } from '../../../ui';
import type { CompareOut } from '../../../api/types';
import { explainPair, jaccardAt, letter } from '../lib/compare';
import { plural } from '../lib/format';

/**
 * The pairwise overlap of the cells. It scrolls inside its own box, so nine cells never push it out of the drawer.
 */
export function OverlapMatrix({
  out,
  summary,
  sharedCount,
}: {
  out: CompareOut | undefined;
  summary: readonly string[];
  sharedCount: number;
}) {
  const n = out?.cells.length ?? 0;
  return (
    <div className="sp-obs-overlap" data-testid="overlap">
      <p className="t-meta">
        Jaccard similarity of the passage sets: shared passages divided by all distinct passages in
        the pair.
      </p>
      {out ? (
        <div className="sp-obs-matrix__scroll" tabIndex={0} role="group" aria-label="Overlap table">
          <table className="sp-obs-matrix" data-testid="matrix">
            <thead>
              <tr>
                <td />
                {out.cells.map((_, j) => (
                  <th key={j} scope="col">
                    {letter(j)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {out.cells.map((_, i) => (
                <tr key={i}>
                  <th scope="row">{letter(i)}</th>
                  {out.cells.map((__, j) => {
                    if (i === j)
                      return (
                        <td key={j} className="sp-obs-matrix__self">
                          {'—'}
                        </td>
                      );
                    const jc = jaccardAt(out.overlap, i, j);
                    const cnt = out.overlap.matrix[i]?.[j]?.count ?? 0;
                    const union = new Set([
                      ...out.cells[i]!.results.map((r) => r.chunk_id),
                      ...out.cells[j]!.results.map((r) => r.chunk_id),
                    ]).size;
                    const why = explainPair(letter(i), letter(j), cnt, union, jc);
                    return (
                      <td key={j}>
                        <Tooltip content={why}>
                          <button
                            type="button"
                            className="sp-obs-matrix__cell"
                            data-jaccard={jc}
                            data-testid="matrix-cell"
                            style={{ ['--j' as string]: jc }}
                            aria-label={`${jc.toFixed(2)}. ${why}`}
                          >
                            {jc.toFixed(2)}
                          </button>
                        </Tooltip>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="t-meta">Loading{'…'}</p>
      )}
      {summary.length > 0 ? (
        <div className="sp-obs-summary" data-testid="overlap-summary">
          {summary.map((s) => (
            <p key={s}>{s}</p>
          ))}
        </div>
      ) : null}
      {n >= 2 ? (
        <p className="t-meta">
          {plural(sharedCount, 'passage')} appear in more than one cell. With overlap on, they carry
          a colour bar and an {'“'}also in{'”'} badge.
        </p>
      ) : null}
    </div>
  );
}
