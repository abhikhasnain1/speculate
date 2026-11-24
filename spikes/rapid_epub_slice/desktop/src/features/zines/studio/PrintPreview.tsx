// Print preview: the imposed sheet with cut and fold lines over the real content, an animated fold diagram (static
// with reduced motion), and a paper choice. Geometry comes from zines/impose.ts (a port of impose.py).
import { useLayoutEffect, useRef, useState } from 'react';
import { Segmented, Select } from '../../../ui';
import { finishedSize, formatLabel, mmLabel } from '../model';
import type { ZineFormat } from '../model';
import { geometry, paperSize, sheetSpecs } from '../impose';
import { useDoc, usePaper } from '../store';
import { PrintSheet } from './PrintSheet';

const PAPERS = [
  { value: 'A4', label: 'A4' },
  { value: 'Letter', label: 'US Letter' },
  { value: 'A3', label: 'A3' },
  { value: 'Tabloid', label: 'Tabloid' },
];

export function FoldDiagram() {
  const steps = [
    { n: 1, text: 'Fold in half along the middle line.' },
    { n: 2, text: 'Cut along the solid line, only between the middle two panels.' },
    { n: 3, text: 'Open it up and push the two ends together so the cut opens into a cross.' },
    { n: 4, text: 'Flatten into a booklet. No glue, no staples.' },
  ];
  return (
    <div className="fold" aria-label="How to fold the sheet">
      <div className="fold__stage" aria-hidden="true">
        <div className="fold__sheet">
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
      </div>
      <ol>
        {steps.map((s) => (
          <li key={s.n}>{s.text}</li>
        ))}
      </ol>
    </div>
  );
}

export function PrintPreview() {
  const zine = useDoc((s) => s.zine)!;
  const size = finishedSize(zine);
  const imposed = zine.format !== 'reader';
  const [paper, setPaper] = usePaper();
  const [sheet, setSheet] = useState('1');
  const root = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 900, h: 600 });
  useLayoutEffect(() => {
    const el = root.current?.parentElement;
    if (!el) return;
    const m = () =>
      setAvail({ w: Math.max(320, el.clientWidth - 64), h: Math.max(240, el.clientHeight - 230) });
    m();
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (!imposed) {
    return (
      <div className="preview" data-testid="print-preview" ref={root}>
        <p className="studio-hint">
          A reader PDF has one page per zine page at {mmLabel(size.w)} × {mmLabel(size.h)} mm. It is
          not imposed, so there is nothing to fold or cut.
        </p>
        <PrintSheet
          fmt="reader"
          marks={false}
          paper={paper}
          sheet="1"
          maxW={avail.w}
          maxH={avail.h}
        />
      </div>
    );
  }
  const fmt = zine.format as Exclude<ZineFormat, 'reader'>;
  const specs = sheetSpecs(fmt);
  let geo;
  try {
    const p = paperSize(paper, zine.custom_mm);
    geo = geometry(p.w, p.h);
  } catch {
    geo = null;
  }
  return (
    <div className="preview" data-testid="print-preview" ref={root}>
      <div className="preview__bar" data-no-select="">
        <Select size="sm" label="Paper" value={paper} onValueChange={setPaper} options={PAPERS} />
        {specs.length > 1 ? (
          <Segmented
            size="sm"
            label="Sheet"
            value={sheet}
            onValueChange={setSheet}
            options={specs.map((s) => ({ value: String(s.number), label: `Sheet ${s.number}` }))}
          />
        ) : null}
        <span className="studio-hint">
          {formatLabel(fmt)} · prints on {paper} · each page {mmLabel(geo?.panelW ?? size.w)} ×{' '}
          {mmLabel(geo?.panelH ?? size.h)} mm
        </span>
      </div>
      <PrintSheet fmt="imposed" marks paper={paper} sheet={sheet} maxW={avail.w} maxH={avail.h} />
      <FoldDiagram />
    </div>
  );
}
