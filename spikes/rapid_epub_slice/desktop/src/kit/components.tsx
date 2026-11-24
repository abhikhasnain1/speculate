import { useId, useState } from 'react';
import {
  Badge,
  Button,
  ConfirmDialog,
  ContextMenu,
  Dialog,
  EmptyState,
  ErrorState,
  IconButton,
  InlineEdit,
  Menu,
  OverflowMenu,
  Popover,
  SearchField,
  Segmented,
  Select,
  Sheet,
  Skeleton,
  SkeletonList,
  Slider,
  SplitView,
  StatusBadge,
  Switch,
  Tag,
  TagInput,
  Tooltip,
  toast,
  toastUndo,
} from '../ui';
import type { IllustrationKind, MenuAction, TagData } from '../ui';
import { Pair, Row, Section } from './kit-parts';

const REGISTRY: TagData[] = [
  { id: 'dystopia', label: 'dystopia', color: 'fluorescent_pink' },
  { id: 'space-opera', label: 'space opera', color: 'blue' },
  { id: 'cyberpunk', label: 'cyberpunk', color: 'teal' },
  { id: 'first-contact', label: 'first contact', color: 'orange' },
  { id: 'solarpunk', label: 'solarpunk', color: 'green' },
  { id: 'new-weird', label: 'new weird', color: 'purple' },
  { id: 'noir', label: 'noir', color: 'burgundy' },
  { id: 'golden-age', label: 'golden age', color: '#c8962e' },
];

const ROW_ACTIONS: MenuAction[] = [
  { id: 'open', label: 'Open', icon: 'file', shortcut: 'Enter' },
  { id: 'rename', label: 'Rename', icon: 'edit', shortcut: 'F2' },
  { id: 'duplicate', label: 'Duplicate', icon: 'copy' },
  { id: 'embed', label: 'Embed', icon: 'sparkles', disabledReason: 'No embedding model installed' },
  { id: 'delete', label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true },
];

export function ButtonsSection() {
  return (
    <Section
      id="buttons"
      eyebrow="04 Components"
      title="Buttons"
      blurb="Library primaries are ink. The pink, hard-shadowed accent button belongs to the studio. A disabled control always says why, in a tooltip and to screen readers."
    >
      <Pair label="Buttons">
        <Row label="Variants">
          <Button variant="primary">Import</Button>
          <Button variant="secondary">Export</Button>
          <Button variant="ghost">Cancel</Button>
          <Button variant="danger">Delete</Button>
          <Button variant="accent" icon="sparkles">
            Apply effect
          </Button>
        </Row>
        <Row label="Sizes">
          <Button size="sm" variant="secondary">
            Small
          </Button>
          <Button size="md" variant="secondary">
            Medium
          </Button>
          <Button size="lg" variant="primary" icon="plus">
            New zine
          </Button>
        </Row>
        <Row label="States">
          <Button variant="primary" icon="upload" shortcut="Mod+I">
            With shortcut
          </Button>
          <Button variant="secondary" disabledReason="Select a text to embed">
            Embed
          </Button>
          <Button variant="primary" loading>
            Saving
          </Button>
        </Row>
        <Row label="Icon buttons">
          <IconButton icon="settings" label="Settings" size="sm" />
          <IconButton icon="settings" label="Settings" size="md" />
          <IconButton icon="settings" label="Settings" size="lg" />
          <IconButton icon="bold" label="Bold" shortcut="Mod+B" pressed />
          <IconButton icon="sparkles" label="Effects" variant="accent" />
          <IconButton icon="trash" label="Delete" variant="danger" />
          <IconButton icon="refresh" label="Refresh" disabledReason="Already up to date" />
        </Row>
      </Pair>
    </Section>
  );
}

export function TagsSection() {
  const [tags, setTags] = useState<TagData[]>([REGISTRY[0] as TagData, REGISTRY[2] as TagData]);
  const [renamed, setRenamed] = useState('');
  return (
    <Section
      id="tags"
      eyebrow="05 Components"
      title="Badges and tags"
      blurb="Status is never colour alone: every badge carries an icon and a word. Tags take their colour from the registry, rename on double-click, and autocomplete."
    >
      <Pair label="Badges and tags">
        <Row label="Status">
          <StatusBadge tone="success" label="Embedded" />
          <StatusBadge tone="warning" label="Needs review" />
          <StatusBadge tone="danger" label="Failed" />
          <StatusBadge tone="info" label="Queued" />
          <StatusBadge tone="neutral" label="Draft" />
          <StatusBadge tone="accent" label="New" />
          <StatusBadge tone="info" label="Embedding" busy />
          <Badge>EPUB</Badge>
        </Row>
        <Row label="Tags">
          {REGISTRY.slice(0, 5).map((t) => (
            <Tag key={t.id} tag={t} />
          ))}
          <Tag tag={REGISTRY[5] as TagData} size="sm" />
        </Row>
        <Row label="Editable: double-click to rename, right-click for more">
          <Tag
            tag={{ id: 'rename-me', label: renamed || 'second person', color: 'orange' }}
            onRemove={() => undefined}
            onRename={(_t, next) => setRenamed(next)}
            actions={[
              { id: 'colour', label: 'Change colour', icon: 'palette' },
              { id: 'merge', label: 'Merge into…', icon: 'merge' },
              { id: 'delete', label: 'Delete tag', icon: 'trash', danger: true },
            ]}
          />
        </Row>
        <Row label="Tag input">
          <div className="kit-wide">
            <TagInput value={tags} onChange={setTags} suggestions={REGISTRY} label="Tags" />
          </div>
        </Row>
      </Pair>
    </Section>
  );
}

export function InputsSection() {
  const [view, setView] = useState('list');
  const [sort, setSort] = useState('recent');
  const [vol, setVol] = useState(62);
  const [motion, setMotion] = useState(true);
  const [q, setQ] = useState('');
  const [title, setTitle] = useState('The Left Hand of Darkness');
  return (
    <Section
      id="inputs"
      eyebrow="06 Components"
      title="Inputs"
      blurb="Fields read as text until hovered or focused. Click a title to edit it: Enter or blur saves, Escape cancels."
    >
      <Pair label="Inputs">
        <Row label="Inline edit">
          <InlineEdit
            label="Title"
            value={title}
            onCommit={(v) => new Promise<void>((r) => setTimeout(() => (setTitle(v), r()), 600))}
            textClassName="t-title"
          />
        </Row>
        <Row label="Search">
          <div className="kit-wide">
            <SearchField
              value={q}
              onValueChange={setQ}
              placeholder="Search sources"
              shortcut="Mod+F"
            />
          </div>
        </Row>
        <Row label="Segmented">
          <Segmented
            label="View"
            value={view}
            onValueChange={setView}
            options={[
              { value: 'list', label: 'List', icon: 'list' },
              { value: 'grid', label: 'Grid', icon: 'grid' },
            ]}
          />
          <Segmented
            label="Theme"
            value="system"
            onValueChange={() => undefined}
            options={[
              { value: 'system', label: 'System', icon: 'monitor', iconOnly: true },
              { value: 'light', label: 'Light', icon: 'sun', iconOnly: true },
              { value: 'night', label: 'Night', icon: 'moon', iconOnly: true },
            ]}
          />
        </Row>
        <Row label="Select">
          <Select
            label="Sort by"
            value={sort}
            onValueChange={setSort}
            options={[
              { value: 'recent', label: 'Recently opened', icon: 'clock' },
              { value: 'title', label: 'Title', icon: 'type' },
              { value: 'author', label: 'Author', icon: 'texts' },
            ]}
          />
        </Row>
        <Row label="Slider">
          <div className="kit-wide">
            <Slider
              label="Layer opacity"
              value={vol}
              onValueChange={setVol}
              formatValue={(v) => `${v}%`}
            />
          </div>
        </Row>
        <Row label="Switch">
          <Switch
            checked={motion}
            onCheckedChange={setMotion}
            label="Reduce motion"
            description="Also follows your system setting."
          />
        </Row>
      </Pair>
    </Section>
  );
}

function ContextRegion() {
  const [last, setLast] = useState('none yet');
  return (
    <ContextMenu actions={ROW_ACTIONS} onAction={setLast}>
      <div className="kit-region" tabIndex={0}>
        <Menu actions={ROW_ACTIONS} onAction={setLast}>
          <Button size="sm" variant="secondary" iconRight="chevron-down">
            Menu
          </Button>
        </Menu>
        <OverflowMenu actions={ROW_ACTIONS} onAction={setLast} label="More actions for this row" />
        <span className="t-meta">Right-click, Shift+F10 or the Menu key. Last: {last}</span>
      </div>
    </ContextMenu>
  );
}

function OverlayDemos() {
  const [dlg, setDlg] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [sheet, setSheet] = useState(false);
  const field = useId();
  return (
    <>
      <Row label="Menus">
        <ContextRegion />
      </Row>
      <Row label="Tooltips">
        <Tooltip content="Bold" shortcut="Mod+B">
          <Button variant="secondary" size="sm">
            Hover me
          </Button>
        </Tooltip>
        <Button variant="secondary" size="sm" disabledReason="Connect an embedding model first">
          Why disabled?
        </Button>
      </Row>
      <Row label="Overlays">
        <Button variant="secondary" onClick={() => setDlg(true)}>
          Dialog
        </Button>
        <Button variant="secondary" onClick={() => setConfirm(true)}>
          Confirm
        </Button>
        <Button variant="secondary" onClick={() => setSheet(true)}>
          Sheet
        </Button>
        <Popover
          label="Rename tag"
          trigger={
            <Button variant="secondary" iconRight="chevron-down">
              Popover
            </Button>
          }
        >
          <label htmlFor={field} className="t-label">
            Tag name
          </label>
          <input id={field} className="kit-input" defaultValue="space opera" />
          <Button size="sm" variant="primary">
            Save
          </Button>
        </Popover>
      </Row>
      <Dialog
        open={dlg}
        onOpenChange={setDlg}
        title="Export zine"
        description="Choose how many sheets to print. You can change this later."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDlg(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => setDlg(false)}>
              Export
            </Button>
          </>
        }
      >
        <Slider label="Copies" min={1} max={40} value={12} onValueChange={() => undefined} />
      </Dialog>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete this database forever?"
        description="Its embeddings cannot be rebuilt without the source texts. This cannot be undone."
        confirmLabel="Delete database"
        danger
        onConfirm={() => toast({ title: 'Database deleted', tone: 'danger' })}
      />
      <Sheet
        open={sheet}
        onOpenChange={setSheet}
        title="Effects"
        description="Live previews, palettes and presets."
        width={360}
      >
        <div className="kit-sheet-demo">
          <Switch checked label="Overprint" onCheckedChange={() => undefined} />
          <Slider
            label="Misregistration"
            value={30}
            onValueChange={() => undefined}
            formatValue={(v) => `${v / 10} px`}
          />
        </div>
      </Sheet>
    </>
  );
}

export function OverlaysSection() {
  return (
    <Section
      id="overlays"
      eyebrow="07 Components"
      title="Menus and overlays"
      blurb="Radix underneath: focus is managed, Escape closes, every action is data. Delete is always last and red."
    >
      <Pair label="Menus and overlays" stack>
        <OverlayDemos />
      </Pair>
    </Section>
  );
}

function SplitDemo() {
  const id = useId().replace(/:/g, '');
  const [swapped, setSwapped] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="kit-split">
      <div className="kit-split__bar">
        <Switch checked={swapped} onCheckedChange={setSwapped} label="Swapped" />
        <Button
          size="sm"
          variant="secondary"
          onClick={() => setCollapsed((c) => !c)}
          icon="panel-right"
        >
          {collapsed ? 'Show' : 'Collapse'} details
        </Button>
        <span className="t-meta">Drag the divider. Double-click it to reset.</span>
      </div>
      <div className="kit-split__stage">
        <SplitView
          id={`kit-${id}`}
          storage={null}
          swapped={swapped}
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
          sideDefaultSize="260px"
          sideMinSize="160px"
          mainMinSize="160px"
          main={<div className="kit-pane kit-pane--main">Compose sheet</div>}
          side={<div className="kit-pane kit-pane--side">Passages</div>}
        />
      </div>
    </div>
  );
}

export function FeedbackSection() {
  const illos: IllustrationKind[] = ['pages', 'orbit', 'search', 'press', 'tray'];
  return (
    <Section
      id="feedback"
      eyebrow="08 Components"
      title="Feedback and layout"
      blurb="Reversible deletes go to Trash at once and offer Undo for eight seconds. Confirm dialogs are for the irreversible. Every view has a designed empty, loading and error state."
    >
      <Pair label="Feedback">
        <Row label="Toasts (top centre, max three)">
          <Button
            variant="secondary"
            onClick={() =>
              toastUndo('Moved 3 texts to Trash', () =>
                toast({ title: 'Restored 3 texts', tone: 'success' }),
              )
            }
          >
            Delete with Undo
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              toast({
                title: 'Imported Dune.epub',
                description: '412 passages found',
                tone: 'success',
              })
            }
          >
            Success
          </Button>
          <Button
            variant="secondary"
            onClick={() => toast({ title: 'Could not reach the engine', tone: 'danger' })}
          >
            Error
          </Button>
        </Row>
        <Row label="Loading">
          <div className="kit-wide">
            <SkeletonList rows={3} label="Loading sources" />
            <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
              <Skeleton width={120} height={16} />
              <Skeleton width={72} height={16} />
            </div>
          </div>
        </Row>
        <Row label="Error">
          <ErrorState
            title="Couldn’t load sources"
            message="The engine did not answer in time."
            onRetry={() => toast({ title: 'Retrying…' })}
          />
        </Row>
      </Pair>
      <Pair label="Empty states" stack>
        <div className="kit-empties">
          {illos.map((k, i) => (
            <EmptyState
              key={k}
              compact
              illustration={k}
              title={
                ['Nothing here yet', 'No databases', 'No matches', 'No zines', 'Trash is empty'][
                  i
                ] as string
              }
              description={
                [
                  'Import an EPUB or drop a file to begin.',
                  'Embed a collection to explore it in Observe.',
                  'Try a shorter search or clear the filters.',
                  'Press a zine from any project.',
                  'Deleted items wait here for 30 days.',
                ][i]
              }
              actions={
                i === 0 ? (
                  <Button variant="primary" icon="upload">
                    Import
                  </Button>
                ) : undefined
              }
            />
          ))}
        </div>
      </Pair>
      <div className="kit-subhead">SplitView</div>
      <Pair label="Split view" stack>
        <SplitDemo />
      </Pair>
    </Section>
  );
}
