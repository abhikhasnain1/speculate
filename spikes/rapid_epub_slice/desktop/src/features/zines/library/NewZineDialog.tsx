// "Start a new zine": title, description, fold format, and the finished size (reader) or paper (booklets). Creates a v2
// (freeform) zine.
import { useMemo, useState } from 'react';
import { Button, Dialog, Segmented, Select } from '../../../ui';
import { useCreateZineV2 } from '../api';
import { FINISHED_MM, PAPER_MM, blankPage, formatLabel, mmLabel, plainSize } from '../model';
import type { ZineFormat } from '../model';
import { geometry, paperSize } from '../impose';

const FORMATS: { value: ZineFormat; label: string; blurb: string }[] = [
  {
    value: 'mini8',
    label: '8-page mini zine',
    blurb: 'One sheet, one cut, folded into a booklet. No glue, no staples.',
  },
  { value: 'two_sheet16', label: '16-page booklet', blurb: 'Two sheets nested together.' },
  {
    value: 'reader',
    label: 'Reader PDF',
    blurb: 'Single pages at a size you choose. Any number of pages.',
  },
];
const SIZE_LABEL: Record<string, string> = {
  A7: 'A7',
  A6: 'A6',
  A5: 'A5',
  half_letter: 'Half letter',
};

export function NewZineDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: (id: string) => void;
}) {
  const create = useCreateZineV2();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [format, setFormat] = useState<ZineFormat>('mini8');
  const [paper, setPaper] = useState('A4');
  const [size, setSize] = useState('A5');
  const [cw, setCw] = useState('148');
  const [ch, setCh] = useState('210');
  const [error, setError] = useState<string | null>(null);

  const custom = size === 'custom' ? { w_mm: Number(cw), h_mm: Number(ch) } : null;
  const preview = useMemo(() => {
    if (format === 'reader') {
      const [w, h] =
        size === 'custom' ? [Number(cw), Number(ch)] : (FINISHED_MM[size] ?? [105, 148]);
      return `Page ${mmLabel(w)} × ${mmLabel(h)} mm`;
    }
    try {
      const p = paperSize(paper);
      const g = geometry(p.w, p.h);
      return plainSize({
        format,
        page_size: paper,
        custom_mm: null,
        finished_size_mm: { w_mm: g.panelW, h_mm: g.panelH },
        page_count: format === 'mini8' ? 8 : 16,
      });
    } catch {
      return 'That paper is too small.';
    }
  }, [format, paper, size, cw, ch]);

  const submit = async () => {
    setError(null);
    if (!title.trim()) {
      setError('Give the zine a title.');
      return;
    }
    if (format === 'reader' && size === 'custom') {
      const w = Number(cw);
      const h = Number(ch);
      if (!(w >= 50 && w <= 1500 && h >= 50 && h <= 1500)) {
        setError('Custom sizes are 50 to 1500 mm on each side.');
        return;
      }
    }
    try {
      const count = format === 'mini8' ? 8 : format === 'two_sheet16' ? 16 : 1;
      const z = await create.mutateAsync({
        title: title.trim(),
        description: description.trim(),
        format,
        page_size: format === 'reader' ? size : paper,
        ...(format === 'reader' && custom ? { custom_mm: custom } : {}),
        pages: Array.from({ length: count }, () => blankPage()),
        version: 2,
      });
      setTitle('');
      setDescription('');
      onOpenChange(false);
      onCreated(z.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      dirty={title !== '' || description !== ''}
      busy={create.isPending}
      title="Start a new zine"
      description="Choose how it folds. You can lay it out freely afterwards."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="accent" loading={create.isPending} onClick={() => void submit()}>
            Create zine
          </Button>
        </>
      }
    >
      <form
        className="zlib-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="zlib-field">
          <span className="t-label">Title</span>
          <input
            className="lib-input lib-input--lg"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Zine title"
            aria-label="Zine title"
            autoFocus
            aria-invalid={error ? true : undefined}
          />
        </label>
        <label className="zlib-field">
          <span className="t-label">Description</span>
          <input
            className="lib-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this zine about? (optional)"
            aria-label="Description"
          />
        </label>
        <div className="zlib-field">
          <span className="t-label">Fold format</span>
          <Segmented
            label="Fold format"
            value={format}
            onValueChange={setFormat}
            options={FORMATS.map((f) => ({ value: f.value, label: f.label }))}
          />
          <p className="studio-hint">{FORMATS.find((f) => f.value === format)?.blurb}</p>
        </div>
        {format === 'reader' ? (
          <div className="zlib-field">
            <Select
              label="Finished page size"
              value={size}
              onValueChange={setSize}
              options={[
                ...Object.entries(FINISHED_MM).map(([id, [w, h]]) => ({
                  value: id,
                  label: `${SIZE_LABEL[id] ?? id} (${mmLabel(w)} × ${mmLabel(h)} mm)`,
                })),
                { value: 'custom', label: 'Custom size' },
              ]}
            />
            {size === 'custom' ? (
              <div className="studio-row">
                <input
                  className="lib-input"
                  style={{ width: 80 }}
                  inputMode="decimal"
                  aria-label="Width in millimetres"
                  value={cw}
                  onChange={(e) => setCw(e.target.value)}
                />
                <span>×</span>
                <input
                  className="lib-input"
                  style={{ width: 80 }}
                  inputMode="decimal"
                  aria-label="Height in millimetres"
                  value={ch}
                  onChange={(e) => setCh(e.target.value)}
                />
                <span className="studio-hint">mm (50 to 1500)</span>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="zlib-field">
            <Select
              label="Designed for paper"
              value={paper}
              onValueChange={setPaper}
              options={Object.entries(PAPER_MM).map(([id, [w, h]]) => ({
                value: id,
                label: `${id === 'Letter' ? 'US Letter' : id} (${mmLabel(w)} × ${mmLabel(h)} mm)`,
              }))}
            />
            <p className="studio-hint">
              Pages keep these proportions. You choose the actual sheet again at export, and any
              paper size works.
            </p>
          </div>
        )}
        <p className="zlib-summary" data-testid="new-zine-summary">
          {formatLabel(format)} · {preview}
        </p>
        {error ? (
          <p className="export__error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
