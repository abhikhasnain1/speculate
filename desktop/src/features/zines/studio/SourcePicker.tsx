// Pick the composition (a text's variant) or the paragraph group a frame shows.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Popover, SearchField } from '../../../ui';
import { unwrap, useApi } from '../../compose/deps';
import { useLatestVariant } from '../render/version';
import { useGroup } from '../render/FrameView';

interface PickableText {
  title: string;
  authors: string[];
  tags: string[];
  variant_count?: number;
}

/**
 * The texts that match what was typed (title, poet or tag, any case; every word must match something), those with
 * compositions first and otherwise in the order they came.
 */
export function filterTexts<T extends PickableText>(texts: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = (t: T) => [t.title, ...t.authors, ...t.tags].join(' | ').toLowerCase();
  const hits = words.length
    ? texts.filter((t) => words.every((w) => hay(t).includes(w)))
    : [...texts];
  return hits
    .map((t, i) => ({ t, i }))
    .sort(
      (a, b) =>
        Number((b.t.variant_count ?? 0) > 0) - Number((a.t.variant_count ?? 0) > 0) || a.i - b.i,
    )
    .map((x) => x.t);
}

export function CompositionPicker({
  value,
  onPick,
}: {
  value: string | null;
  onPick: (variantId: string, revision: number) => void;
}) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // the button names the composition that is chosen, so it is always clear what the frame shows
  const chosen = useLatestVariant(value).data;
  const texts = useQuery({
    queryKey: ['zines', 'pick', 'texts'],
    enabled: open,
    queryFn: async ({ signal }) => unwrap(await api.listTexts('', '', { signal })).texts,
  });
  const shown = useMemo(() => filterTexts(texts.data ?? [], query), [texts.data, query]);
  const detail = useQuery({
    queryKey: ['zines', 'pick', 'text', text],
    enabled: open && !!text,
    queryFn: async ({ signal }) => unwrap(await api.getText(text!, { signal })).text,
  });
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Choose a composition"
      trigger={
        <Button
          size="sm"
          variant="secondary"
          data-no-select=""
          aria-label={
            value ? `Composition: ${chosen?.name ?? 'loading'}. Change it` : 'Choose composition'
          }
          title={value ? `${chosen?.name ?? 'Composition'}: choose another` : 'Choose composition'}
          data-testid="composition-picker"
        >
          <span className="studio-pick__name">
            {value ? (chosen?.name ?? 'Composition') : 'Choose composition'}
          </span>
        </Button>
      }
    >
      <div className="studio-pick" data-no-select="">
        {!text ? (
          <>
            <p className="studio-pick__title">Texts</p>
            <SearchField
              size="sm"
              value={query}
              onValueChange={setQuery}
              placeholder="Search by title, poet or tag"
              label="Search texts"
              autoFocus
            />
            {(texts.data ?? []).length === 0 ? (
              <p className="studio-hint">No texts yet. Create one in Library, then compose it.</p>
            ) : shown.length === 0 ? (
              <p className="studio-hint" data-testid="pick-none">
                No text matches “{query.trim()}”.
              </p>
            ) : null}
            <ul>
              {shown.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => setText(t.id)}>
                    {t.title}
                    {t.authors.length ? <small> · {t.authors.join(', ')}</small> : null}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <button type="button" className="studio-link" onClick={() => setText(null)}>
              Back to texts
            </button>
            <p className="studio-pick__title">Compositions</p>
            <p className="studio-hint">Pick the one this frame shows.</p>
            <ul>
              {(detail.data?.variants ?? []).map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    aria-current={v.id === value ? 'true' : undefined}
                    className={v.id === value ? 'is-on' : undefined}
                    onClick={() => {
                      setOpen(false);
                      // The list can be a moment old (Compose may have saved since): pin the newest version, which is
                      // what was picked. The listed one stands in only if the engine cannot be asked.
                      void api
                        .getVariant(v.id)
                        .then((r) => (r.ok ? r.data.variant.revision : v.revision))
                        .catch(() => v.revision)
                        .then((rev) => onPick(v.id, Math.max(rev, v.revision)));
                    }}
                  >
                    {v.name || 'Untitled composition'}{' '}
                    <small>
                      · {v.change_count} changes{v.id === value ? ' · chosen' : ''}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Popover>
  );
}

export function GroupPicker({
  value,
  onPick,
}: {
  value: string | null;
  onPick: (groupId: string) => void;
}) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const chosen = useGroup(value).data;
  const groups = useQuery({
    queryKey: ['zines', 'pick', 'groups'],
    enabled: open,
    queryFn: async ({ signal }) => unwrap(await api.listGroups('', { signal })).groups,
  });
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Choose a paragraph group"
      trigger={
        <Button
          size="sm"
          variant="secondary"
          data-no-select=""
          title={
            value
              ? `${chosen?.name ?? 'Paragraph group'}: choose another`
              : 'Choose a paragraph group'
          }
          aria-label={
            value ? `Paragraph group: ${chosen?.name ?? 'loading'}. Change it` : 'Choose group'
          }
        >
          <span className="studio-pick__name">
            {value ? (chosen?.name ?? 'Paragraph group') : 'Choose group'}
          </span>
        </Button>
      }
    >
      <div className="studio-pick" data-no-select="">
        <p className="studio-pick__title">Paragraph groups</p>
        {(groups.data ?? []).length === 0 ? (
          <p className="studio-hint">No groups yet. Make one in Observe.</p>
        ) : null}
        <ul>
          {(groups.data ?? []).map((g) => (
            <li key={g.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(g.id);
                  setOpen(false);
                }}
              >
                {g.name} <small>· {g.member_count} passages</small>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Popover>
  );
}
