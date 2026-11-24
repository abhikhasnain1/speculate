// Grid view of the zine library: the cover is the hero (a real page, rendered by the page renderer at full quality),
// with the title, the plain-language size and the status underneath. Nothing is drawn over the text.
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ContextMenu, useEditKeys } from '../../../ui';
import type { MenuAction } from '../../../ui';
import { relativeTime } from '../../library/format';
import { plainSize } from '../model';
import type { ZineV2 } from '../model';
import { StatusBadge } from './StatusBadge';
import { ZineCover } from './ZineCover';

const COVER_H = 240;

export function ZineGrid({
  zines,
  getActions,
  onAction,
  onOpen,
  inspector,
}: {
  zines: readonly ZineV2[];
  getActions: (z: ZineV2) => readonly MenuAction[];
  onAction: (id: string, z: ZineV2) => void;
  onOpen: (z: ZineV2) => void;
  inspector: (z: ZineV2 | null) => ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const current = zines.find((z) => z.id === selected) ?? null;
  const listRef = useRef<HTMLUListElement>(null);
  // Delete with the focus anywhere but on a card (after a click on the toolbar, on the page body): the selected zine goes
  // to the Trash like it does from the card. Focus on a card is the card's own handler.
  useEditKeys({
    delete: (e) => {
      if (!current || (e && (e.key !== 'Delete' || listRef.current?.contains(e.target as Node))))
        return false;
      onAction('delete', current);
      return true;
    },
  });
  return (
    <div className="zgrid" data-testid="zine-grid">
      <ul ref={listRef} className="zgrid__list" aria-label="Zines">
        {zines.map((z) => (
          <li key={z.id}>
            <ContextMenu actions={getActions(z)} onAction={(id) => onAction(id, z)}>
              <button
                type="button"
                aria-pressed={z.id === selected}
                className={`zcard ${z.id === selected ? 'is-on' : ''}`}
                onClick={() => setSelected(z.id)}
                onDoubleClick={() => onOpen(z)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onOpen(z);
                  if (e.key === 'Delete') {
                    e.preventDefault();
                    onAction('delete', z);
                  }
                }}
              >
                <span className="zcard__cover" style={{ height: COVER_H }}>
                  <ZineCover zine={z} height={COVER_H - 24} hires />
                </span>
                <span className="zcard__title">{z.title}</span>
                <span className="zcard__meta">{plainSize(z)}</span>
                <span className="zcard__foot">
                  <StatusBadge zine={z} />
                  <span className="zcard__time">{relativeTime(z.updated_at)}</span>
                </span>
              </button>
            </ContextMenu>
          </li>
        ))}
      </ul>
      <aside className="zgrid__side" aria-label="Zine details">
        {inspector(current)}
      </aside>
    </div>
  );
}
