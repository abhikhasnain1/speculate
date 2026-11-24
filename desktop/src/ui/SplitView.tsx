import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import type { PanelImperativeHandle } from 'react-resizable-panels';
import { cx } from './cx';

export interface SplitViewProps {
  /** Unique id; sizes are remembered per id. */
  id: string;
  main: ReactNode;
  side: ReactNode;
  /** Reverse the panel order. Layout is always computed by the browser, so swapping is just a re-order. */
  swapped?: boolean;
  /** Size strings use CSS units supported by react-resizable-panels ("360px", "30%"). */
  sideDefaultSize?: string;
  sideMinSize?: string;
  sideMaxSize?: string;
  mainMinSize?: string;
  /** Controlled collapse of the side panel. */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  /** Accessible names for the two panels and the resize handle. */
  mainLabel?: string;
  sideLabel?: string;
  className?: string;
  /** Persist sizes. Defaults to localStorage when available; pass null to disable. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

const memoryStorage = (() => {
  const mem = new Map<string, string>();
  return {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  };
})();

let cachedStorage: Pick<Storage, 'getItem' | 'setItem'> | undefined;
function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  if (cachedStorage) return cachedStorage;
  try {
    localStorage.getItem('sp:probe');
    cachedStorage = localStorage;
  } catch {
    cachedStorage = memoryStorage; // storage blocked or unavailable
  }
  return cachedStorage;
}

/** Two panels with a draggable divider: remembered sizes, collapse, double-click to reset, `swapped`. */
export function SplitView({
  id,
  main,
  side,
  swapped = false,
  sideDefaultSize = '360px',
  sideMinSize = '240px',
  sideMaxSize = '60%',
  mainMinSize = '320px',
  collapsed = false,
  onCollapsedChange,
  mainLabel = 'Main',
  sideLabel = 'Details',
  className,
  storage,
}: SplitViewProps) {
  const sideRef = useRef<PanelImperativeHandle | null>(null);
  const store = storage === null ? memoryStorage : (storage ?? defaultStorage());
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: `sp-split-${id}`,
    storage: store,
  });

  useEffect(() => {
    const p = sideRef.current;
    if (!p) return;
    if (collapsed && !p.isCollapsed()) p.collapse();
    if (!collapsed && p.isCollapsed()) p.expand();
  }, [collapsed]);

  const mainPanel = (
    <Panel
      key="main"
      id="main"
      minSize={mainMinSize}
      className="sp-split__panel"
      aria-label={mainLabel}
    >
      {main}
    </Panel>
  );
  const sidePanel = (
    <Panel
      key="side"
      id="side"
      panelRef={sideRef}
      defaultSize={sideDefaultSize}
      minSize={sideMinSize}
      maxSize={sideMaxSize}
      collapsible
      collapsedSize={0}
      groupResizeBehavior="preserve-pixel-size"
      onResize={(size) => onCollapsedChange?.(size.asPercentage === 0)}
      className="sp-split__panel"
      aria-label={sideLabel || undefined}
    >
      {side}
    </Panel>
  );
  const handle = (
    <Separator
      key="sep"
      className="sp-split__handle"
      aria-label={`Resize ${sideLabel.toLowerCase()}`}
    />
  );

  return (
    <Group
      id={`sp-split-${id}`}
      orientation="horizontal"
      className={cx('sp-split', swapped && 'sp-split--swapped', className)}
      defaultLayout={defaultLayout}
      onLayoutChanged={onLayoutChanged}
      data-swapped={swapped || undefined}
    >
      {swapped ? [sidePanel, handle, mainPanel] : [mainPanel, handle, sidePanel]}
    </Group>
  );
}
