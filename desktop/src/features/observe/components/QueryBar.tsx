import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type {
  Group,
  QuerySpec,
  RegionItem,
  RegionLevelName,
  SurpriseScope,
} from '../../../api/types';
import {
  Button,
  Icon,
  IconButton,
  Menu,
  Popover,
  Segmented,
  Select,
  type SelectOption,
} from '../../../ui';
import { useElementSize } from '../lib/hooks';
import {
  MAX_BOTH,
  MAX_TERMS,
  MIN_BOTH,
  analyze,
  arithmeticSpec,
  axisSpec,
  bothSpec,
  bridgeSpec,
  contrastSpec,
  editState,
  examplesSpec,
  looksArithmetic,
  surpriseSpec,
  termsFromText,
  termsToText,
  validate,
  type QueryMode,
  type Term,
} from '../lib/query';
import { regionName } from '../lib/regions';
import { EMPTY_TRAY, useObserveStore } from '../store';
import {
  BothPanel,
  BridgePanel,
  ContrastPanel,
  ExamplesTrayPanel,
  MODE_HINTS,
  SurprisePanel,
  type SourceOption,
} from './QueryModes';

export interface QueryBarHandle {
  load(spec: QuerySpec): void;
  clear(): void;
  focus(): void;
  /** Switches to "Like these" (a passage was just added to the examples). */
  showExamples(): void;
  /** Validates and returns the spec ({@code null} when invalid, with a message shown). */
  build(): QuerySpec | null;
  /** The query the bar holds if it is complete, without showing an error or changing the bar; null otherwise. */
  peek(): QuerySpec | null;
}

export interface QueryBarProps {
  /** The current database or group choice (`db:<id>` or `grp:<id>`). */
  choice: string;
  choices: readonly SelectOption[];
  onChoose(choice: string): void;
  onSubmit(spec: QuerySpec): void;
  /** The query was emptied (Clear, or Search with nothing to search for): its results go from the screen. */
  onClear?(): void;
  /** The database being searched: example passages belong to it. */
  dbId: string;
  /** Its sources, for Distinctive passages. */
  sources: readonly SourceOption[];
  /** Saved groups of this database, to load as examples. */
  groups: readonly Group[];
  /** The regions of the map (both levels), for Bridges; empty until they are ready. */
  regions?: readonly RegionItem[];
  readOnly: boolean;
  busy: boolean;
  /** Back, Forward and History, shown on the hint line under the bar. */
  trailing?: ReactNode;
  /** A row under the search row: Must contain and the filter chips. */
  below?: ReactNode;
  /** Saves the picked examples as a label (3B). */
  onSaveLabel?(): void;
}

interface Msg {
  text: string;
  danger: boolean;
}

/** Enter submits, except while an input method (IME) is composing: that Enter confirms the composition. */
function isSubmit(e: KeyboardEvent): boolean {
  return e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229;
}

/** Narrower than this and the bar drops to a short placeholder and an icon-only Search. */
const COMPACT_W = 640;
const NARROW_W = 780;
const SLIM_W = 780;
/** Under this width the search types fold into one menu (the radios and More would take two lines). */
const TIGHT_W = 590;
const WEIGHT_MIN = 0.1;
const WEIGHT_MAX = 10;

/** The weight of one term: keeps what is typed (so it can be cleared and retyped) and clamps on blur. */
function WeightField({
  value,
  label,
  readOnly,
  onChange,
}: {
  value: number;
  label: string;
  readOnly: boolean;
  onChange(v: number): void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((cur) => (parseFloat(cur) === value ? cur : String(value)));
  }, [value]);
  return (
    <input
      type="number"
      min={WEIGHT_MIN}
      max={WEIGHT_MAX}
      step={0.1}
      value={text}
      readOnly={readOnly}
      aria-label={label}
      onChange={(e) => {
        setText(e.target.value);
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v) && v > 0) onChange(Math.min(v, WEIGHT_MAX));
      }}
      onBlur={() => {
        const v = parseFloat(text);
        const clamped = Number.isFinite(v) ? Math.min(Math.max(v, WEIGHT_MIN), WEIGHT_MAX) : value;
        setText(String(clamped));
        onChange(clamped);
      }}
    />
  );
}

const BLANK_BOTH = (): string[] => ['', ''];

/** The search types behind the "More" menu: they have no one-line text syntax and need room of their own. */
const MORE_MODES: { id: QueryMode; label: string }[] = [
  { id: 'examples', label: 'Like these, not those' },
  { id: 'contrast', label: 'Distinctive passages' },
  { id: 'surprise', label: 'Outliers' },
  { id: 'bridge', label: 'Bridges' },
];
const MAIN_MODES: readonly QueryMode[] = ['text', 'arithmetic', 'axis', 'both'];

const BLANK_TERMS = (): Term[] => [
  { text: '', weight: 1 },
  { text: '', weight: 1 },
];

export const QueryBar = forwardRef<QueryBarHandle, QueryBarProps>(function QueryBar(props, ref) {
  const { readOnly, busy } = props;
  const [mode, setModeState] = useState<QueryMode>('text');
  const [text, setText] = useState('');
  const [terms, setTerms] = useState<Term[]>([]);
  const [neg, setNeg] = useState('');
  const [pos, setPos] = useState('');
  const [anchor, setAnchor] = useState('');
  const [showTerms, setShowTerms] = useState(true);
  const [both, setBoth] = useState<string[]>(BLANK_BOTH);
  const [target, setTarget] = useState<string[]>([]);
  const [against, setAgainst] = useState<string[]>([]);
  const [againstRest, setAgainstRest] = useState(true);
  const [scope, setScope] = useState<SurpriseScope>('neighbours');
  const [near, setNear] = useState('');
  const [bridgeLevel, setBridgeLevel] = useState<RegionLevelName>('fine');
  const [bridgeA, setBridgeA] = useState('');
  const [bridgeB, setBridgeB] = useState('');
  const storedTray = useObserveStore((s) => s.examples);
  const tray = storedTray.dbId === props.dbId ? storedTray : { ...EMPTY_TRAY, dbId: props.dbId };
  const setExamples = useObserveStore((s) => s.setExamples);
  const clearExamples = useObserveStore((s) => s.clearExamples);
  const [msg, setMsgState] = useState<Msg | null>(null);
  /** True while the bar is only being asked whether it holds a query: nothing is shown or changed for that. */
  const quiet = useRef(false);
  const setMsg = useCallback((m: Msg | null) => {
    if (!quiet.current) setMsgState(m);
  }, []);
  /** True while the text field holds edits that the term rows do not yet reflect. */
  const [textDirty, setTextDirty] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const barW = useElementSize(rootRef).w;
  const compact = barW < COMPACT_W;
  /** Seven search types need room: below this Search is icon-only so the row stays on one line. */
  const slim = barW < SLIM_W;
  /** Arithmetic adds a Terms button: it goes icon-only before the field is squeezed. */
  const narrow = barW < NARROW_W;
  /** A bar this narrow shows the search type as one menu, so the field, the guide and Search share one row. */
  const tight = barW < TIGHT_W;
  const hintId = useId();
  const negRef = useRef<HTMLInputElement>(null);

  const termsBlank = (ts: readonly Term[]) => ts.every((t) => t.text.trim() === '');

  const setMode = useCallback(
    (next: QueryMode, user = false) => {
      if (next === mode) return;
      const filled = both.map((t) => t.trim()).filter(Boolean);
      let baseText = mode === 'both' ? filled.join(' & ') : text;
      let nextText = baseText;
      let nextTerms = terms;
      if (mode === 'arithmetic' && next === 'text') nextText = termsToText(terms);
      if (next === 'both') {
        const pieces = baseText
          .split('&')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, MAX_BOTH);
        while (pieces.length < MIN_BOTH) pieces.push('');
        setBoth(mode === 'both' ? both : pieces);
      }
      if (next === 'arithmetic') {
        baseText = mode === 'both' ? baseText : text;
        if ((mode === 'text' || mode === 'both') && baseText.trim() !== '') {
          const parsed = looksArithmetic(baseText)
            ? termsFromText(baseText)
            : { terms: [{ text: baseText.trim(), weight: 1 }], error: '' };
          if (parsed.error === '') nextTerms = parsed.terms;
        }
        if (nextTerms.length === 0) nextTerms = BLANK_TERMS();
        nextText = termsBlank(nextTerms) ? '' : termsToText(nextTerms);
      }
      setText(nextText);
      setTerms(nextTerms);
      setTextDirty(false);
      setMsg(null);
      setModeState(next);
      if (next === 'arithmetic') setShowTerms(true);
      if (user)
        setTimeout(() => {
          if (next === 'axis') negRef.current?.focus();
          else if (next === 'text' || next === 'arithmetic') textRef.current?.focus();
          else rootRef.current?.querySelector<HTMLElement>('[data-qm-focus]')?.focus();
        }, 0);
    },
    [mode, text, terms, both],
  );

  const load = useCallback(
    (spec: QuerySpec) => {
      const st = editState(spec);
      setModeState(st.mode);
      setText(st.text);
      setTerms(st.terms);
      setNeg(st.negative);
      setPos(st.positive);
      setAnchor(st.anchor);
      setBoth(st.both.length >= MIN_BOTH ? st.both : BLANK_BOTH());
      setTarget(st.target);
      setAgainst(st.against);
      setAgainstRest(st.against.length === 0);
      setScope(st.scope);
      setNear(st.near);
      setBridgeLevel(st.bridgeLevel);
      setBridgeA(st.bridgeA);
      setBridgeB(st.bridgeB);
      if (spec.kind === 'examples')
        setExamples(
          props.dbId,
          st.like.map((id) => ({ id, text: '', source_title: '' })),
          st.unlike.map((id) => ({ id, text: '', source_title: '' })),
        );
      setTextDirty(false);
      setMsg(null);
    },
    [props.dbId, setExamples],
  );

  const clear = useCallback(() => {
    setText('');
    setNeg('');
    setPos('');
    setAnchor('');
    setBoth(BLANK_BOTH());
    setTarget([]);
    setAgainst([]);
    setNear('');
    if (mode === 'examples') clearExamples();
    setTerms(mode === 'arithmetic' ? BLANK_TERMS() : []);
    setTextDirty(false);
    setMsg(null);
    props.onClear?.();
    setTimeout(() => (mode === 'axis' ? negRef : textRef).current?.focus(), 0);
  }, [mode, clearExamples, props.onClear]);

  const build = useCallback((): QuerySpec | null => {
    const fail = (text: string): null => {
      setMsg({ text, danger: true });
      return null;
    };
    if (mode === 'both') {
      const spec = bothSpec(both.map((t) => t.trim()).filter(Boolean));
      const bad = validate(spec);
      if (bad) return fail(bad);
      setMsg(null);
      return spec;
    }
    if (mode === 'examples') {
      const spec = examplesSpec(
        tray.like.map((p) => p.id),
        tray.unlike.map((p) => p.id),
      );
      const bad = validate(spec);
      if (bad) return fail(bad);
      setMsg(null);
      return spec;
    }
    if (mode === 'contrast') {
      // "Chosen sources" with none chosen must not quietly mean "the rest".
      const spec: QuerySpec =
        againstRest || against.length > 0
          ? contrastSpec(target, againstRest ? [] : against)
          : { kind: 'contrast', target: [...target], against: [] };
      const bad = validate(spec);
      if (bad) return fail(bad);
      setMsg(null);
      return spec;
    }
    if (mode === 'bridge') {
      if ((bridgeA === '') !== (bridgeB === ''))
        return fail('Pick both regions to look between two, or neither to look between any.');
      const all = props.regions ?? [];
      const name = (id: string) => {
        const r = all.find((x) => x.id === Number(id));
        return r ? regionName(r) : '';
      };
      const pair: [number, number] | null =
        bridgeA !== '' ? [Number(bridgeA), Number(bridgeB)] : null;
      const spec = bridgeSpec(bridgeLevel, pair, pair ? [name(bridgeA), name(bridgeB)] : null);
      const bad = validate(spec);
      if (bad) return fail(bad);
      setMsg(null);
      return spec;
    }
    if (mode === 'surprise') {
      const spec = surpriseSpec(scope, near);
      const bad = validate(spec);
      if (bad) return fail(bad);
      setMsg(null);
      return spec;
    }
    if (mode === 'axis') {
      const spec = axisSpec(neg, pos, anchor);
      const bad = validate(spec);
      if (bad) {
        setMsg({ text: bad, danger: true });
        return null;
      }
      setMsg(null);
      return spec;
    }
    if (mode === 'arithmetic') {
      // The term rows are the query; the text field is only another way of editing them. One term is enough.
      if (textDirty) {
        const parsed = termsFromText(text);
        if (parsed.error !== '') {
          setMsg({ text: parsed.error, danger: true });
          return null;
        }
      }
      const filled = terms.filter((t) => t.text.trim() !== '');
      const spec = arithmeticSpec(filled);
      const bad = filled.length === 0 ? 'Add at least one term.' : validate(spec);
      if (bad) {
        setMsg({ text: bad, danger: true });
        return null;
      }
      setMsg(null);
      return spec;
    }
    const a = analyze(text, mode);
    if (!a.ok || !a.spec) {
      setMsg({ text: a.error, danger: true });
      return null;
    }
    if (a.kind === 'both' && a.spec.kind === 'both') {
      // `sea & grief` typed as free text: switch to the Both editor.
      setBoth([...a.spec.terms]);
      setModeState('both');
      setMsg({ text: 'Read as Both: a passage must match every term.', danger: false });
    } else if (a.kind === 'arithmetic' && a.spec.kind === 'arithmetic') {
      // `a + b - c` typed as free text: switch to the arithmetic editor.
      setTerms(a.spec.terms.map((t) => ({ text: t.text, weight: t.weight ?? 1 })));
      setModeState('arithmetic');
      setShowTerms(true);
      setMsg({
        text: 'Read as arithmetic: terms are added and subtracted. Edit weights under Terms.',
        danger: false,
      });
    } else setMsg(null);
    return a.spec;
  }, [
    mode,
    text,
    terms,
    textDirty,
    neg,
    pos,
    anchor,
    both,
    tray,
    target,
    against,
    againstRest,
    scope,
    near,
    bridgeLevel,
    bridgeA,
    bridgeB,
    props.regions,
  ]);

  useImperativeHandle(
    ref,
    () => ({
      load,
      clear,
      build,
      peek: () => {
        quiet.current = true;
        try {
          return build();
        } finally {
          quiet.current = false;
        }
      },
      focus: () => {
        if (mode === 'axis') negRef.current?.focus();
        else if (mode === 'text' || mode === 'arithmetic') textRef.current?.focus();
        else rootRef.current?.querySelector<HTMLElement>('[data-qm-focus]')?.focus();
      },
      showExamples: () => {
        if (mode === 'examples') return;
        setModeState('examples');
        setMsg(null);
      },
    }),
    [load, clear, build, mode],
  );

  const submit = () => {
    if (readOnly) return;
    /** Nothing typed or picked in this search type. */
    const blank =
      mode === 'axis'
        ? neg.trim() === '' && pos.trim() === '' && anchor.trim() === ''
        : mode === 'both'
          ? both.every((t) => t.trim() === '')
          : mode === 'examples'
            ? tray.like.length === 0 && tray.unlike.length === 0
            : mode === 'contrast'
              ? target.length === 0
              : mode === 'text' || mode === 'arithmetic'
                ? text.trim() === '' && terms.every((t) => t.text.trim() === '')
                : false;
    const spec = build();
    if (spec) props.onSubmit(spec);
    else if (blank) props.onClear?.(); // nothing to search for: the last results do not stay
  };

  const onText = (v: string) => {
    setText(v);
    setMsg(null); // an old error does not outlive the edit that may have fixed it
    if (mode === 'arithmetic') {
      const parsed = termsFromText(v);
      if (parsed.error === '') setTerms(parsed.terms);
      setTextDirty(v.trim() !== '');
    }
  };
  const editTerms = (next: Term[]) => {
    setTerms(next);
    setText(termsBlank(next) ? '' : termsToText(next.filter((t) => t.text.trim() !== '')));
    setTextDirty(false);
    setMsg(null);
  };

  const hasInput = mode === 'axis' ? neg !== '' || pos !== '' || anchor !== '' : text !== '';
  /** Search types with no single text field: their controls sit in a panel under the bar. */
  const panelMode =
    mode === 'both' ||
    mode === 'examples' ||
    mode === 'contrast' ||
    mode === 'surprise' ||
    mode === 'bridge';
  const moreActive = !MAIN_MODES.includes(mode);
  const moreLabel = MORE_MODES.find((m) => m.id === mode)?.label ?? 'More';

  return (
    <div
      ref={rootRef}
      className="sp-obs-qbar"
      data-testid="query-bar"
      data-busy={busy || undefined}
      data-compact={compact || undefined}
      data-slim={slim || undefined}
      data-mode={mode}
    >
      <div className="sp-obs-qbar__row">
        <Select
          className="sp-obs-qbar__db"
          label="Database or saved group"
          value={props.choice}
          options={props.choices}
          placeholder="Choose a database"
          size="sm"
          wrap
          onValueChange={props.onChoose}
        />
        {tight ? (
          <Select
            className="sp-obs-qbar__mode"
            label="Query mode"
            size="sm"
            value={mode}
            disabled={readOnly}
            onValueChange={(m) => !readOnly && setMode(m as QueryMode, true)}
            options={[
              { value: 'text', label: 'Text' },
              { value: 'arithmetic', label: 'Arithmetic' },
              { value: 'axis', label: 'Axis' },
              { value: 'both', label: 'Both' },
              ...MORE_MODES.map((m) => ({ value: m.id, label: m.label })),
            ]}
          />
        ) : (
          <Segmented<QueryMode>
            label="Query mode"
            size="sm"
            value={mode}
            disabled={readOnly}
            onValueChange={(m) => !readOnly && setMode(m, true)}
            options={[
              { value: 'text', label: 'Text' },
              { value: 'arithmetic', label: 'Arithmetic' },
              { value: 'axis', label: 'Axis' },
              { value: 'both', label: 'Both' },
            ]}
          />
        )}
        {tight ? null : (
          <Menu
            align="start"
            actions={MORE_MODES.map((m) => ({ id: m.id, label: m.label }))}
            onAction={(id) => !readOnly && setMode(id as QueryMode, true)}
          >
            <Button
              size="sm"
              variant={moreActive ? 'primary' : 'secondary'}
              iconRight="chevron-down"
              aria-pressed={moreActive}
              title="More ways to search"
              disabled={readOnly}
              data-testid="more-modes"
            >
              {moreActive ? moreLabel : 'More'}
            </Button>
          </Menu>
        )}
        {panelMode ? <span className="sp-obs-qbar__grow" /> : null}
        <div className="sp-obs-qbar__field" hidden={panelMode}>
          <Icon name="search" size={18} />
          {mode === 'axis' ? (
            <div className="sp-obs-qbar__axis">
              <input
                ref={negRef}
                value={neg}
                readOnly={readOnly}
                placeholder="one idea (calm)"
                aria-label="First idea"
                onChange={(e) => {
                  setNeg(e.target.value);
                  setMsg(null);
                }}
                onKeyDown={(e) => isSubmit(e) && submit()}
              />
              <span aria-hidden="true">{'\u2194'}</span>
              <input
                value={pos}
                readOnly={readOnly}
                placeholder="the other idea (violent)"
                aria-label="Second idea"
                onChange={(e) => {
                  setPos(e.target.value);
                  setMsg(null);
                }}
                onKeyDown={(e) => isSubmit(e) && submit()}
              />
              <input
                value={anchor}
                readOnly={readOnly}
                placeholder={'about\u2026 (optional)'}
                title="Only rank passages about this word"
                aria-label="Only passages about (optional)"
                onChange={(e) => {
                  setAnchor(e.target.value);
                  setMsg(null);
                }}
                onKeyDown={(e) => isSubmit(e) && submit()}
              />
            </div>
          ) : (
            <input
              ref={textRef}
              className="sp-obs-qbar__text"
              value={text}
              readOnly={readOnly}
              aria-label="Query"
              aria-describedby={hintId}
              title={MODE_HINTS[mode]}
              placeholder={
                compact
                  ? 'Search\u2026'
                  : mode === 'arithmetic'
                    ? 'sea + storm \u2212 calm'
                    : 'Search a word or phrase'
              }
              onChange={(e) => onText(e.target.value)}
              onKeyDown={(e) => isSubmit(e) && submit()}
              data-testid="query-input"
            />
          )}
          {hasInput && !readOnly ? (
            <IconButton icon="close" label="Clear the query" size="md" onClick={clear} />
          ) : null}
        </div>
        {mode === 'arithmetic' ? (
          <Button
            size="sm"
            variant="secondary"
            iconRight={showTerms ? 'chevron-up' : 'chevron-down'}
            aria-expanded={showTerms}
            aria-label={showTerms ? 'Hide terms' : 'Show terms'}
            onClick={() => setShowTerms((v) => !v)}
          >
            {narrow ? null : 'Terms'}
          </Button>
        ) : null}
        <Popover
          label="Ways to search"
          side="bottom"
          align="end"
          trigger={<IconButton icon="help" label="Query guide" size="md" />}
        >
          <div className="sp-obs-help">
            <h3 className="t-16">Ways to search</h3>
            <p className="sp-obs-help__now">{MODE_HINTS[mode]}</p>
            <dl>
              <dt>Text</dt>
              <dd>fog city: a word or a phrase, matched by meaning</dd>
              <dt>Arithmetic</dt>
              <dd>
                sea + storm {'\u2212'} calm: terms added and subtracted; weights under Terms (2{' '}
                {'\u00d7'} sea)
              </dd>
              <dt>Both</dt>
              <dd>
                sea &amp; grief: only passages that match every term (2{'\u2013'}4). Each card shows
                its score for each term
              </dd>
              <dt>Like these, not those</dt>
              <dd>
                pick passages with the like and not like icons on a result; the search finds more
                like the first and unlike the second. The passages you picked are never in the
                results
              </dd>
              <dt>Distinctive passages</dt>
              <dd>
                choose sources, and see the passages that set them apart from the rest of the
                database (or from other sources you choose). Not the same as the distinctive words
                in the passages panel, which lists words, not passages
              </dd>
              <dt>Bridges</dt>
              <dd>
                passages that sit between two regions of the map, because their nearest neighbours
                belong to both. Pick two regions to look between just those
              </dd>
              <dt>Outliers</dt>
              <dd>
                the odd ones out: passages unlike the ones around them, or unlike their whole
                source. Add an about word to look only at one subject
              </dd>
              <dt>Axis</dt>
              <dd>
                calm {'\u2194'} violent, about {'\u201c'}sea{'\u201d'}: ranks passages by how far
                they lean toward one idea or the other
              </dd>
            </dl>
            <p className="t-meta">
              Scores show how related a passage is to the query in the model's space, not whether it
              is correct.
            </p>
          </div>
        </Popover>
        <Button
          variant="primary"
          size="sm"
          icon="search"
          onClick={submit}
          disabled={readOnly}
          loading={busy}
          className="sp-obs-qbar__go"
          aria-label="Search"
        >
          {slim ? null : 'Search'}
        </Button>
      </div>
      <div className="sp-obs-qbar__sub">
        {/* What this search type does: read by assistive tech here, and shown in the guide (the ? button) and as the field's tooltip. */}
        <p className="sp-obs-qbar__hint sp-obs-sr" data-testid="query-hint" id={hintId}>
          {MODE_HINTS[mode]}
        </p>
        {props.below}
        {props.trailing}
      </div>
      {mode === 'both' ? (
        <BothPanel terms={both} readOnly={readOnly} onChange={setBoth} onSubmit={submit} />
      ) : null}
      {mode === 'examples' ? (
        <ExamplesTrayPanel
          tray={tray}
          groups={props.groups}
          readOnly={readOnly}
          busy={busy}
          onRun={submit}
          onClear={props.onClear}
          onSaveLabel={props.onSaveLabel}
        />
      ) : null}
      {mode === 'contrast' ? (
        <ContrastPanel
          sources={props.sources}
          target={target}
          against={against}
          againstRest={againstRest}
          readOnly={readOnly}
          onTarget={(t) => {
            setTarget(t);
            setMsg(null);
          }}
          onAgainst={(t) => {
            setAgainst(t);
            setMsg(null);
          }}
          onAgainstRest={(r) => {
            setAgainstRest(r);
            setMsg(null);
          }}
        />
      ) : null}
      {mode === 'surprise' ? (
        <SurprisePanel
          scope={scope}
          near={near}
          readOnly={readOnly}
          onScope={setScope}
          onNear={(v) => {
            setNear(v);
            setMsg(null);
          }}
          onSubmit={submit}
        />
      ) : null}
      {mode === 'bridge' ? (
        <BridgePanel
          regions={props.regions ?? []}
          level={bridgeLevel}
          a={bridgeA}
          b={bridgeB}
          readOnly={readOnly}
          onLevel={setBridgeLevel}
          onA={(v) => {
            setBridgeA(v);
            setMsg(null);
          }}
          onB={(v) => {
            setBridgeB(v);
            setMsg(null);
          }}
        />
      ) : null}
      {mode === 'arithmetic' && showTerms ? (
        <div className="sp-obs-terms" data-testid="terms-panel">
          <p className="t-meta">
            Each term is embedded and added (+) or subtracted ({'\u2212'}) with its weight.
          </p>
          {terms.map((t, i) => (
            <div className="sp-obs-term" key={i} data-testid="term-row">
              <Button
                size="sm"
                variant="secondary"
                disabled={readOnly}
                aria-label={`Add or subtract term ${i + 1}`}
                onClick={() =>
                  editTerms(terms.map((x, j) => (j === i ? { ...x, weight: -x.weight } : x)))
                }
              >
                {t.weight < 0 ? '\u2212' : '+'}
              </Button>
              <label className="sp-obs-term__w">
                <span aria-hidden="true">{'\u00d7'}</span>
                <WeightField
                  value={Math.abs(t.weight)}
                  label={`Weight of term ${i + 1}`}
                  readOnly={readOnly}
                  onChange={(v) =>
                    editTerms(
                      terms.map((x, j) =>
                        j === i ? { ...x, weight: v * (x.weight < 0 ? -1 : 1) } : x,
                      ),
                    )
                  }
                />
              </label>
              <input
                className="sp-obs-term__text"
                value={t.text}
                readOnly={readOnly}
                placeholder="term"
                aria-label={`Term ${i + 1}`}
                onChange={(e) =>
                  editTerms(terms.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))
                }
                onKeyDown={(e) => isSubmit(e) && submit()}
              />
              <IconButton
                icon="close"
                label={`Remove term ${i + 1}`}
                size="md"
                disabled={readOnly || terms.length <= 1}
                onClick={() => editTerms(terms.filter((_, j) => j !== i))}
              />
            </div>
          ))}
          <Button
            size="sm"
            variant="secondary"
            icon="plus"
            disabled={readOnly || terms.length >= MAX_TERMS}
            onClick={() => setTerms([...terms, { text: '', weight: 1 }])}
          >
            Add term
          </Button>
        </div>
      ) : null}
      {msg ? (
        <p
          className={msg.danger ? 'sp-obs-notice sp-obs-notice--error' : 'sp-obs-notice'}
          role={msg.danger ? 'alert' : 'status'}
          data-testid="query-message"
        >
          {msg.text}
        </p>
      ) : null}
    </div>
  );
});
