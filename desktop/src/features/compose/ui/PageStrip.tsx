import { Button, ContextMenu, IconButton, Tooltip } from '../../../ui';
import type { Page } from '../deps';

export interface PageStripProps {
  pages: readonly Page[];
  index: number;
  /** Page-break offsets (engine characters). */
  breaks: readonly number[];
  onGo: (index: number) => void;
  onAddBreak: () => void;
  addDisabledReason?: string;
  /** How the break's position is chosen, shown as the button's tooltip. */
  addHint?: string;
  onRemoveBreak: (offset: number) => void;
  /** Narrow window: the page break action is an icon (its name and hint are the tooltip). */
  compact?: boolean;
}

/** The pages along the bottom. Right-click (or Delete on) a break between two pages removes it. */
export function PageStrip({
  pages,
  index,
  breaks,
  onGo,
  onAddBreak,
  addDisabledReason,
  addHint,
  onRemoveBreak,
  compact,
}: PageStripProps) {
  return (
    <nav className="cmp-pages" aria-label="Pages">
      <IconButton
        icon="chevron-left"
        size="sm"
        label="Previous page"
        shortcut="Alt+ArrowLeft"
        disabledReason={index === 0 ? 'This is the first page' : undefined}
        onClick={() => onGo(index - 1)}
      />
      <ol className="cmp-pages__list">
        {pages.map((p, i) => (
          <li key={p.index} className="cmp-pages__item">
            {i > 0 && breaks.includes(p.char_start) ? (
              <ContextMenu
                actions={[
                  { id: 'remove', label: 'Remove page break', icon: 'trash', danger: true },
                ]}
                onAction={() => onRemoveBreak(p.char_start)}
              >
                <button
                  type="button"
                  className="cmp-pages__break"
                  aria-label={`Page break before page ${i + 1}. Press Delete or right-click to remove it.`}
                  onKeyDown={(e) => {
                    if (e.key === 'Delete' || e.key === 'Backspace') {
                      e.preventDefault();
                      onRemoveBreak(p.char_start);
                    }
                  }}
                />
              </ContextMenu>
            ) : null}
            <button
              type="button"
              className="cmp-pages__page"
              aria-current={i === index ? 'page' : undefined}
              onClick={() => onGo(i)}
            >
              Page {i + 1}
            </button>
          </li>
        ))}
      </ol>
      <IconButton
        icon="chevron-right"
        size="sm"
        label="Next page"
        shortcut="Alt+ArrowRight"
        disabledReason={index >= pages.length - 1 ? 'This is the last page' : undefined}
        onClick={() => onGo(index + 1)}
      />
      {compact ? (
        <IconButton
          icon="plus"
          size="sm"
          label={addHint ? `Page break. ${addHint}` : 'Page break'}
          disabledReason={addDisabledReason}
          onClick={onAddBreak}
        />
      ) : (
        <Tooltip content={addHint ?? 'Start a new page at the cursor'}>
          <Button
            size="sm"
            variant="ghost"
            icon="plus"
            onClick={onAddBreak}
            disabledReason={addDisabledReason}
            aria-label={addHint ? `Page break. ${addHint}` : undefined}
          >
            Page break
          </Button>
        </Tooltip>
      )}
    </nav>
  );
}
