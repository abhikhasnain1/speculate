// "Show": which details of the source a composition or context frame prints around its words. Each is a switch that is
// saved in the zine and respected on the canvas, in thumbnails and in print. A frame made before a switch existed keeps
// what it showed (the new ones are off).
import { Switch } from '../../../ui';
import { Segmented } from '../../../ui';
import type { CompContextFrame, CompositionFrame, ContextFrame, Frame } from '../model';
import { CONTEXT_PART_DEFAULTS } from '../contextDisplay';
import { useGroup } from '../render/FrameView';
import { useFrameVersion } from '../render/version';
import { act } from './actions';
import { NumField } from './NumField';
import { BarPopover } from './FramePanels';

type Flag = keyof CompositionFrame | keyof ContextFrame | keyof CompContextFrame;
interface Toggle {
  flag: Flag;
  label: string;
  hint: string;
}

/** What each kind of frame can show. The labels are the words a person uses for them. */
export const COMPOSITION_TOGGLES: readonly Toggle[] = [
  { flag: 'show_title', label: 'Title', hint: "The poem's title." },
  {
    flag: 'show_author',
    label: 'Author',
    hint: 'The poet, under the title. Left out when the poem has none.',
  },
  { flag: 'show_source', label: 'Source', hint: 'The title of the source text.' },
  { flag: 'show_marks', label: 'Changed words', hint: 'Mark the words you changed.' },
  {
    flag: 'replaced_words',
    label: 'Replaced words',
    hint: 'List what each changed word replaced.',
  },
];
export const CONTEXT_TOGGLES: readonly Toggle[] = [
  {
    flag: 'show_source',
    label: 'Source',
    hint: 'The title of the source each passage comes from.',
  },
  { flag: 'show_credits', label: 'Author', hint: 'Who wrote it.' },
  { flag: 'show_pages', label: 'Page numbers', hint: 'The page each passage is on.' },
  { flag: 'show_scores', label: 'Match scores', hint: 'How close each passage is to the search.' },
];

/** What a Context frame (the composition's context) can show: each part of a row, the group labels and the meta line. */
export const COMP_CONTEXT_TOGGLES: readonly Toggle[] = [
  {
    flag: 'show_original',
    label: 'Replaced word',
    hint: 'The word that stood there before, in the composition’s effect.',
  },
  { flag: 'strike_original', label: 'Struck through', hint: 'Cross the replaced word out.' },
  { flag: 'show_arrow', label: 'Arrow', hint: 'An arrow from the replaced word to the new one.' },
  { flag: 'show_replacement', label: 'New word', hint: 'The word that replaced it.' },
  { flag: 'show_source', label: 'Source', hint: 'The source and page the new word came from.' },
  { flag: 'show_label', label: 'Group labels', hint: 'Sentence or stanza headings.' },
  { flag: 'show_meta', label: 'Passage notes', hint: 'The line under each source passage.' },
];

const NUMBER_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];

/**
 * How many of a paragraph group's passages the frame shows. A group can hold far more than a page can: the first N
 * are shown, the rest stay in the group. Fit text suggests N when the passages do not fit at any size.
 */
function PassagesShown({ f }: { f: ContextFrame }) {
  const group = useGroup(f.group_id);
  let members = (group.data?.members ?? []).filter((m) => !m.excluded);
  if (f.members !== 'all') {
    const want = new Set(f.members);
    members = members.filter((m) => want.has(m.chunk_id));
  }
  const total = members.length;
  if (!f.group_id || total < 2) return null;
  const shown = Math.min(total, f.limit ?? total);
  return (
    <div className="zctx-pop__num" data-testid="passages-shown">
      <span className="studio-hint">
        Passages shown: the first of the group, in its order. The others stay in the group.
      </span>
      <NumField
        label="Passages shown"
        unit={`of ${total}`}
        value={shown}
        min={1}
        max={total}
        step={1}
        onCommit={(n) => {
          const count = Math.round(n);
          act.update(
            { limit: count >= total ? null : count } as Partial<Frame>,
            count >= total ? 'Show every passage' : `Show the first ${count} passages`,
          );
        }}
      />
    </div>
  );
}

/**
 * Which part of the poem a composition frame shows. A poem split with page breaks in Compose has several parts; a poem too
 * long for one zine page is split there, and each part gets its own frame on its own page.
 */
function PoemPart({ f }: { f: CompositionFrame }) {
  const ver = useFrameVersion(f.variant_id, f.revision);
  const parts = ver.variant?.pages.length ?? 0;
  if (parts < 2) return null;
  const shown = Math.min(parts, f.page + 1);
  return (
    <div className="zctx-pop__num" data-testid="poem-part">
      <span className="studio-hint">
        The poem has page breaks in Compose. Show one part in each frame, a part per page.
      </span>
      <NumField
        label="Poem part"
        unit={`of ${parts}`}
        value={shown}
        min={1}
        max={parts}
        step={1}
        onCommit={(n) =>
          act.update(
            { page: Math.round(n) - 1 } as Partial<Frame>,
            `Show part ${Math.round(n)} of the poem`,
          )
        }
      />
    </div>
  );
}

export function MetaToggles({ f }: { f: CompositionFrame | ContextFrame | CompContextFrame }) {
  // A composition frame that shows its Context draws Context rows: it has the Context's part switches, saved in
  // `context_display` (what is not set there uses the defaults a new Context starts with).
  const ctxOfComposition = f.type === 'composition' && f.shows === 'context';
  const rowsLike = f.type === 'comp_context' || ctxOfComposition;
  const toggles = ctxOfComposition
    ? COMP_CONTEXT_TOGGLES
    : f.type === 'composition'
      ? COMPOSITION_TOGGLES
      : f.type === 'comp_context'
        ? COMP_CONTEXT_TOGGLES
        : CONTEXT_TOGGLES;
  const on = (ctxOfComposition
    ? { ...CONTEXT_PART_DEFAULTS, ...f.context_display }
    : f) as unknown as Record<string, boolean | string>;
  const numberValue = on.show_number as boolean | 'auto';
  const setFlag = (flag: string, value: boolean | 'auto', what: string) =>
    act.update(
      (ctxOfComposition
        ? { context_display: { ...f.context_display, [flag]: value } }
        : { [flag]: value }) as Partial<Frame>,
      what,
    );
  const shown =
    toggles.filter((t) => on[t.flag]).length + (rowsLike && numberValue !== false ? 1 : 0);
  return (
    <BarPopover
      label="Show or hide details"
      tip="Show or hide details on the page"
      local="eye"
      testId="panel-details"
      pressed={shown === 0 ? false : undefined}
    >
      <section className="studio-bar-pop__sec" aria-label="Details to show">
        <h3 className="studio-bar-pop__h">Show on the page</h3>
        {rowsLike ? (
          <div className="zctx-pop__num">
            <span className="studio-hint">
              Numbers: automatic when the composition shows citation numbers
            </span>
            <div data-testid="context-numbers">
              <Segmented
                label="Numbers"
                size="sm"
                value={numberValue === 'auto' ? 'auto' : numberValue ? 'on' : 'off'}
                onValueChange={(v) =>
                  setFlag('show_number', v === 'auto' ? 'auto' : v === 'on', 'Context numbers')
                }
                options={NUMBER_OPTIONS}
              />
            </div>
          </div>
        ) : null}
        {f.type === 'context' ? <PassagesShown f={f} /> : null}
        {f.type === 'composition' && !ctxOfComposition ? <PoemPart f={f} /> : null}
        {toggles.map((t) => (
          <Switch
            key={t.flag}
            label={t.label}
            description={t.hint}
            checked={Boolean(on[t.flag])}
            onCheckedChange={(v) =>
              setFlag(t.flag, v, `${v ? 'Show' : 'Hide'} ${t.label.toLowerCase()}`)
            }
          />
        ))}
      </section>
    </BarPopover>
  );
}
