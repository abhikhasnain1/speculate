import { sameNumber } from '../../lib/grammar';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { CSSProperties } from 'react';
import type { Editor } from '@tiptap/core';
import {
  Button,
  ConfirmDialog,
  DEFAULT_PRESETS,
  Dialog,
  ErrorState,
  FormatBar,
  IconButton,
  OverflowMenu,
  Segmented,
  Select,
  Skeleton,
  SplitView,
  Tooltip,
  contextMenuKeyDown,
  cx,
  toast,
  toastUndo,
  useEditKeys,
} from '../../ui';
import type { MenuAction } from '../../ui';
import { ScreenFrame, shellStore, useFocusMode } from '../../shell';
import { playInteraction } from '../../shell/sound';
import { navigate, useRoute } from '../../app/router';
import { useDatabase, useGroups } from '../../api/queries';
import { ComposeEditor } from './editor/ComposeEditor';
import type { ComposeEditorHandle, SelectionInfo, WordHit } from './editor/ComposeEditor';
import { useComposeSession } from './session/useComposeSession';
import { useComposeTabs } from './session/tabs';
import { CitationNotes, InkFilters, effectScopeStyle, useCitationMargins } from './effects';
import type { MarkLike } from './effects';
import { tokenIndexAt } from './lib/tokens';
import { candidateSpans } from './lib/highlights';
import type { PassageExtras } from './lib/highlights';
import { lemmaForWord, patternSpans, selectionWordRange } from './lib/language';
import { splitLines } from './lib/docmap';
import { readPaper, paperPx } from './lib/paper';
import type { PaperSetting } from './lib/paper';
import type { Box } from './lib/place';
import { clampZoom, fitZoom, scrollForAnchor, stepZoom, wheelFactor } from './lib/zoom';
import { ApiError } from './deps';
import type { Change, GroupMember, Mark, Token } from './deps';
import { PassagesPanel, SourcePassageCard } from './ui/PassagesPanel';
import type { PassageFocus } from './ui/PassagesPanel';
import { WordPanel } from './ui/WordPanel';
import { EFFECTS_DRAWER_W, HISTORY_SHEET_W } from './ui/sheetWidths';
import { ViewControls } from './ui/ViewControls';
import { ThemePanel } from './ui/ThemePanel';
import { useSteering } from './session/useSteering';
import { PageStrip } from './ui/PageStrip';
import { ToolButton, ToolGroup } from './ui/ToolButton';
import { ConflictDialog, GroupSelector } from './ui/GroupSelector';
import { HistorySheet } from './ui/HistorySheet';
import { EffectsDrawer } from './ui/EffectsDrawer';
import { TreatAsDialog } from './ui/TreatAsDialog';
import { useRenderContext } from './ui/useRenderContext';
import { useMedia } from './ui/useMedia';
import { useBarLevel } from './ui/useBarLevel';
import { useStructure, useWordLanguage } from './api';
import type { EngineBlock, PosChoice, WordQuery } from './api';
import { StructureStatus } from './ui/StructureStatus';
import { PhrasePanel } from './ui/PhrasePanel';
import './compose.css';

const BODY_ONLY = [DEFAULT_PRESETS[0]!];

/** The zoom each text was last left at, for the length of the session (the sheet is laid out again at this zoom). */
const zoomByText = new Map<string, number>();

function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readStored(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function storeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* storage blocked */
  }
}

/** The first paragraph with some substance, for the Effects previews. */
export function samplePassage(text: string, base: number): { text: string; start: number } {
  const { lines, breaks } = splitLines(text);
  let cs = base;
  let pick: { text: string; start: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (!pick && line.trim().length >= 24) pick = { text: line, start: cs };
    cs += line.length + ((breaks[i] as number | undefined) ?? 0);
  }
  const chosen = pick ?? { text: text.slice(0, 200), start: base };
  if (chosen.text.length <= 190) return chosen;
  const cut = chosen.text.lastIndexOf(' ', 190);
  return { text: chosen.text.slice(0, cut > 60 ? cut : 190), start: chosen.start };
}

export function ComposeScreen({ textId }: { textId: string }) {
  const route = useRoute();
  const variantParam = route.query.get('variant');
  const groupParam = route.query.get('group') ?? route.query.get('group_id');
  const sheetRef = useRef<ComposeEditorHandle>(null);
  const flushEditor = useCallback(async () => {
    await sheetRef.current?.flush();
  }, []);
  const s = useComposeSession({ textId, variantParam, groupParam, beforeWrite: flushEditor });
  const ctx = useRenderContext();
  const [focusMode] = useFocusMode();
  // The shell's own focus mechanism (header and rail hide together), the same as its Mod+Alt+F command.
  const setFocusMode = (on: boolean) => shellStore.set({ focus: on, railHidden: on });
  // Under 1200 px the passages open in a narrower split beside the text, never over it.
  const narrow = useMedia('(max-width: 1199px)');
  const groupsQ = useGroups();
  const dbQ = useDatabase(s.group?.db_id);
  // Theme steering (3C): opt-in, remembered per text. While it is on, a click's candidates lean toward the theme.
  const steering = useSteering(textId, s.group?.db_id);
  s.steerRef.current = steering.steer;

  const [swapped, setSwappedState] = useState(() => readStored('speculate.compose.swapped'));
  const setSwapped = (on: boolean) => {
    setSwappedState(on);
    storeFlag('speculate.compose.swapped', on);
  };
  const [sideCollapsed, setSideCollapsed] = useState(false);
  const [passagesOpen, setPassagesOpen] = useState(false); // the narrow split under 1200 px
  const [revertOpen, setRevertOpen] = useState(false);
  const [typeHint, setTypeHint] = useState(false);
  /** Bumped when the sheet resizes, reflows or scrolls: floating cards re-measure their word. */
  const [layoutTick, setLayoutTick] = useState(0);
  const [effectsOpen, setEffectsOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [treatOpen, setTreatOpen] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [selection, setSelection] = useState<SelectionInfo>({
    empty: true,
    rect: null,
    range: null,
  });
  /** The word panel's language tools are open, and the lemma whose forms are lit in the passages (both reset with the panel). */
  const [langOpen, setLangOpen] = useState(false);
  const [lemmaPin, setLemmaPin] = useState<{ pos: string; lemma: string } | null>(null);
  const [focusStart, setFocusStart] = useState<number | null>(null);
  const [hoverRange, setHoverRange] = useState<{ start: number; end: number } | null>(null);
  /** The one word panel: open from a right-click on a word until empty space is clicked or the same word is right-clicked. */
  const [panelOpen, setPanelOpen] = useState(false);
  /** The phrase menu: open from a right-click on a dragged-over stretch of words, until it is clicked away or Escape. */
  const [phraseOpen, setPhraseOpen] = useState(false);
  /** The similar structure last stepped to (0-based), or null before the first step. */
  const [phraseStep, setPhraseStep] = useState<number | null>(null);
  const [phraseAt, setPhraseAt] = useState<{ anchor: Box; bounds: Box } | null>(null);
  const [passageFocus, setPassageFocus] = useState<PassageFocus | null>(null);
  const [panelAt, setPanelAt] = useState<{ anchor: Box; bounds: Box } | null>(null);
  const sheetEl = useRef<HTMLDivElement>(null);
  const stageEl = useRef<HTMLDivElement>(null);
  const [zoom, setZoomState] = useState(() => {
    const q = Number(route.query.get('zoom'));
    return clampZoom(q > 0 ? q / 100 : (zoomByText.get(textId) ?? 1));
  });
  const zoomRef = useRef(zoom);
  const [view, setView] = useState<{ w: number; h: number } | null>(null);
  const [paperSaving, setPaperSaving] = useState(false);
  const [paperDraft, setPaperDraft] = useState<{ paper: PaperSetting | null } | null>(null);

  const text = s.textDetail;
  const variant = s.variant;
  const members: GroupMember[] = useMemo(() => s.group?.members ?? [], [s.group]);
  // What can change the bar's width needs: the group and variant names, the Effects drawer, the bound state.
  const [barRef, barWidth, barLevel] = useBarLevel(
    `${s.group?.name ?? ''}|${variant?.name ?? ''}|${effectsOpen ? 1 : 0}|${s.bound ? 1 : 0}`,
  );
  const memberById = useMemo(() => new Map(members.map((m) => [m.chunk_id, m])), [members]);

  // ---- tabs
  const openTab = useComposeTabs((t) => t.open);
  const tabs = useComposeTabs((t) => t.tabs);
  const closeTab = useComposeTabs((t) => t.close);
  useEffect(() => {
    if (text) openTab({ textId, title: text.title });
  }, [text, textId, openTab]);
  // A text deleted elsewhere (404): its tab closes itself, with a word about it, and the next tab opens.
  const textGone = s.textError instanceof ApiError && s.textError.status === 404;
  useEffect(() => {
    if (!textGone) return;
    const title = useComposeTabs.getState().tabs.find((t) => t.textId === textId)?.title;
    const next = closeTab(textId);
    toast({
      title: title
        ? `“${title}” was deleted, so its tab was closed.`
        : 'This text was deleted, so its tab was closed.',
    });
    window.location.replace(`#${next ? `/compose/${next.textId}` : '/texts'}`);
  }, [textGone, textId, closeTab]);

  // ---- derived view of the current page
  const pageBase = s.page.char_start;
  const pageText = s.fullText.slice(pageBase, s.page.char_end);
  const docKey = `${s.docId}|${s.pageIndex}`;
  const breaks: number[] = variant ? variant.page_breaks : (text?.page_breaks ?? []);
  const pageMarks = useMemo(
    () => s.marks.filter((m) => m.start >= pageBase && m.end <= s.page.char_end),
    [s.marks, pageBase, s.page.char_end],
  );

  // ---- effects: text settings and line height on the sheet, margin numbers kept apart
  const fxCfg = { marks: s.effects.marks, text: s.effects.text };
  const [blockDraft, setBlockDraft] = useState<Partial<EngineBlock>>({});
  const blockPending = useRef<Partial<EngineBlock>>({});
  const blockTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const blockLive: EngineBlock = { ...s.block, ...blockDraft };
  const sheetScope = effectScopeStyle(fxCfg, blockLive.size ?? 18) as CSSProperties;
  const { format: sessionFormat } = s;
  /** The Effects drawer's Text section edits the block (font, size, kerning, line spacing, alignment): preview at once, save once. */
  const changeBlock = useCallback(
    (patch: Partial<EngineBlock>) => {
      blockPending.current = { ...blockPending.current, ...patch };
      setBlockDraft((d) => ({ ...d, ...patch }));
      clearTimeout(blockTimer.current);
      blockTimer.current = setTimeout(() => {
        const out = blockPending.current;
        blockPending.current = {};
        void sessionFormat({ block: out as Record<string, unknown> }).finally(() =>
          setBlockDraft({}),
        );
      }, 350);
    },
    [sessionFormat],
  );
  useEffect(() => () => clearTimeout(blockTimer.current), []);
  useCitationMargins(
    sheetEl,
    (s.effects.marks.style === 'cite_sup' || s.effects.marks.style === 'cite_sub') &&
      s.effects.marks.citations === 'margin',
    [pageMarks, pageText, s.effects.marks, s.effects.text, blockLive.size, blockLive.font],
  );

  // ---- the Effects drawer previews use the user's own paragraph
  const sample = useMemo(() => {
    const par = samplePassage(pageText, pageBase);
    const end = par.start + par.text.length;
    const real: MarkLike[] = s.marks
      .filter((m) => m.start >= par.start && m.end <= end)
      .slice(0, 2)
      .map((m) => ({
        start: m.start - par.start,
        end: m.end - par.start,
        original: m.original,
        current: m.current,
        index: m.index,
        pos: m.pos,
      }));
    if (real.length) return { text: par.text, marks: real };
    const words = s.tokens.filter(
      (t) => t.is_word && t.char_start >= par.start && t.char_end <= end,
    );
    const picks = [words[2], words[Math.min(8, Math.max(3, words.length - 2))]].filter(
      (t, i, a): t is Token => Boolean(t) && a.indexOf(t) === i,
    );
    const synthetic: MarkLike[] = picks
      .sort((a, b) => a.char_start - b.char_start)
      .map((t, i) => ({
        start: t.char_start - par.start,
        end: t.char_end - par.start,
        original: candidateSpans(s.lexicon, t.pos ?? 'NOUN', t.text)[0]?.form ?? 'before',
        current: t.text,
        index: i,
        pos: t.pos ?? undefined,
      }));
    return { text: par.text, marks: synthetic };
  }, [pageText, pageBase, s.marks, s.tokens, s.lexicon]);
  const passageSample = useMemo(() => {
    const first = members.find((m) => !m.excluded);
    const raw = (
      first?.text ?? 'The grey harbour keeps a patient lantern above the quiet water.'
    ).trim();
    const txt = raw.length > 150 ? raw.slice(0, Math.max(40, raw.lastIndexOf(' ', 150))) : raw;
    const spans: { start: number; end: number }[] = [];
    for (const m of txt.matchAll(/[\p{L}]{5,}/gu)) {
      if (spans.length < 2 && (m.index ?? 0) > 8)
        spans.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
      if (spans.length >= 2) break;
    }
    return { text: txt, spans };
  }, [members]);

  // ---- word interactions
  /** The current word. With no current word there is no word panel, so it closes with it. */
  const changeFocus = useCallback((start: number | null) => {
    setFocusStart(start);
    if (start === null) setPanelOpen(false);
  }, []);
  /**
   * A right-click (or the Menu key, or Shift+F10) on a word: opens the panel; on the word whose panel is open it
   * closes it; on another word the panel moves to that word. Empty space (null) closes it.
   */
  const onContextWord = (hit: WordHit | null) => {
    setPhraseOpen(false);
    if (!hit) {
      setPanelOpen(false);
      return;
    }
    const start = hit.token.char_start;
    if (panelOpen && focusStart === start) {
      setPanelOpen(false);
      return;
    }
    setFocusStart(start);
    setPanelOpen(true);
    // A swapped word also brings its source passage forward, open with the surrounding passages (the passages pane,
    // or the panel itself in focus mode).
    const m = markAt(start);
    if (m?.chunk_id && m.chunk_char_start !== null && m.chunk_char_end !== null) {
      setPassageFocus({
        chunk_id: m.chunk_id,
        start: m.chunk_char_start,
        end: m.chunk_char_end,
        nonce: Date.now(),
        expand: true,
      });
      if (!focusMode) {
        if (narrow) setPassagesOpen(true);
        else setSideCollapsed(false);
      }
    }
  };
  const markAt = (start: number): Mark | undefined => s.marks.find((m) => m.start === start);
  const onCycle = (hit: WordHit, dir: 1 | -1) => {
    playInteraction();
    s.cycle(hit.token, dir);
  };
  const onHoverWord = (hit: WordHit | null) => {
    if (!hit) {
      s.setHover(null);
      setHoverRange(null);
      return;
    }
    const m = markAt(hit.token.char_start);
    const hoverPos = m?.pos ?? hit.token.pos ?? 'X';
    s.setHover({
      pos: hoverPos,
      original: m?.original ?? hit.token.text,
      // Every form of the word's lemma lights up in the passages too: run -> ran. A swapped word is read as it stands now.
      lemma: lemmaForWord(
        m ? m.current : hit.token.text,
        hoverPos,
        m ? undefined : hit.token.lemma,
        s.lexicon,
      ),
    });
    setHoverRange({ start: hit.token.char_start, end: hit.token.char_end });
  };

  // The source of a swap: bring the passage forward and mark the exact span.
  const lastCycleKey = s.lastCycle?.change.id;
  useEffect(() => {
    const src = s.lastCycle?.source;
    if (!src?.chunk_id) return undefined;
    setPassageFocus({
      chunk_id: src.chunk_id,
      start: src.char_start,
      end: src.char_end,
      nonce: Date.now(),
    });
    const t = setTimeout(() => setPassageFocus(null), 1600);
    return () => clearTimeout(t);
  }, [lastCycleKey]);

  // A click with no group chosen asks for one.
  useEffect(() => {
    if (s.needGroup > 0) {
      setGroupOpen(true);
      toast({ title: 'Choose a paragraph group first. Swapped words come from its passages.' });
    }
  }, [s.needGroup]);

  // ---- following the layout: a resize, a reflow of the text or a scroll moves the words, so the cards move with them
  const scrollEl = useRef<HTMLDivElement>(null);
  const ready = Boolean(text) && s.variantId !== undefined && !(s.variantId && !variant);
  useEffect(() => {
    const sheet = sheetEl.current;
    if (!ready || !sheet) return undefined;
    let raf = 0;
    const scroller = scrollEl.current;
    /** The room the scroll area gives the sheet (unzoomed pixels): the free-width sheet fills it, Fit width uses it. */
    const measure = () => {
      if (!scroller) return;
      const cs = getComputedStyle(scroller);
      const w =
        scroller.clientWidth -
        (parseFloat(cs.paddingLeft) || 0) -
        (parseFloat(cs.paddingRight) || 0);
      const h =
        scroller.clientHeight -
        (parseFloat(cs.paddingTop) || 0) -
        (parseFloat(cs.paddingBottom) || 0);
      setView((old) => (old && old.w === w && old.h === h ? old : { w, h }));
    };
    measure();
    const bump = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        measure();
        setLayoutTick((t) => t + 1);
      });
    };
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(bump);
    ro?.observe(sheet);
    if (scroller) ro?.observe(scroller);
    const prose = sheet.querySelector('.cmp-prose');
    if (prose) ro?.observe(prose);
    scroller?.addEventListener('scroll', bump, { passive: true });
    window.addEventListener('resize', bump);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      scroller?.removeEventListener('scroll', bump);
      window.removeEventListener('resize', bump);
    };
  }, [ready]);
  // ---- positions of the candidate strip and the hover card (relative to the sheet)
  const focusToken: Token | null = useMemo(() => {
    if (focusStart === null) return null;
    const i = tokenIndexAt(s.tokens, focusStart);
    const t = i === -1 ? null : (s.tokens[i] as Token);
    return t && t.is_word && t.char_start === focusStart ? t : null;
  }, [focusStart, s.tokens, variant?.revision]);
  const panelShown = panelOpen && focusToken !== null;
  useLayoutEffect(() => {
    const bounds = scrollEl.current?.getBoundingClientRect();
    const r =
      panelShown && focusToken
        ? sheetRef.current?.rectForChars(focusToken.char_start, focusToken.char_end)
        : null;
    if (!bounds || !r) {
      setPanelAt(null);
      return;
    }
    // An open side sheet (Effects, History) covers the strip along the right edge of the window: the panel stays left of it.
    const covered = effectsOpen ? EFFECTS_DRAWER_W : historyOpen ? HISTORY_SHEET_W : 0;
    const right = covered ? Math.min(bounds.right, window.innerWidth - covered) : bounds.right;
    const next = {
      anchor: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      bounds: { left: bounds.left, top: bounds.top, right, bottom: bounds.bottom },
    };
    setPanelAt((old) => (old && JSON.stringify(old) === JSON.stringify(next) ? old : next));
  }, [
    panelShown,
    focusToken,
    variant?.revision,
    s.pageIndex,
    s.pending.length,
    layoutTick,
    zoom,
    effectsOpen,
    historyOpen,
  ]);
  const focusHit: WordHit | null = useMemo(
    () =>
      focusToken
        ? { index: tokenIndexAt(s.tokens, focusToken.char_start), token: focusToken }
        : null,
    [focusToken, s.tokens],
  );
  const stripMark = focusToken ? markAt(focusToken.char_start) : undefined;
  const stripOriginal = stripMark?.original ?? focusToken?.text ?? '';
  const stripPos = stripMark?.pos ?? focusToken?.pos ?? null;
  const localForms = useMemo(
    () =>
      stripPos
        ? // The candidates the engine cycles through: a plural noun is swapped for plural nouns, a singular for singular.
          sameNumber(
            (s.lexicon?.[stripPos] ?? []).filter((f) => f.form !== stripOriginal),
            stripOriginal,
            stripPos,
          ).map((f) => f.form)
        : [],
    [s.lexicon, stripPos, stripOriginal],
  );

  // ---- the language tools of the word panel
  const wordQuery: WordQuery | null =
    panelShown && focusToken
      ? {
          id: variant?.id ?? textId,
          revision: variant?.revision ?? 0,
          start: focusToken.char_start,
          end: focusToken.char_end,
          groupId: s.groupId,
          keepForm: s.keepForm,
          steer: steering.steer,
        }
      : null;
  const steerNote = steering.steer
    ? { name: steering.name, onOff: () => steering.setOn(false) }
    : null;
  // The first steered swap can take seconds while the engine reads the theme: say so, as the candidate list does
  // (a skeleton and "Loading"), after a beat so a quick swap does not flash it.
  const steerBusyNow = s.busy && steering.steer !== null;
  const [steerBusy, setSteerBusy] = useState(false);
  useEffect(() => {
    if (!steerBusyNow) {
      setSteerBusy(false);
      return undefined;
    }
    const t = window.setTimeout(() => setSteerBusy(true), 300);
    return () => window.clearTimeout(t);
  }, [steerBusyNow]);
  const wordLanguage = useWordLanguage(wordQuery);
  // With "Keep the form" on, a click cycles through the engine's list of words in the word's form: the strip shows that one.
  const stripForms =
    s.keepForm && wordLanguage.data?.cycle_forms && wordLanguage.data.word === focusToken?.text
      ? wordLanguage.data.cycle_forms
      : localForms;
  useEffect(() => {
    if (!panelShown) {
      setLangOpen(false);
      setLemmaPin(null);
    }
  }, [panelShown]);
  useEffect(() => setLemmaPin(null), [focusStart]);

  // ---- highlight by structure: a drag over some words asks for their part-of-speech pattern, and the closest matching
  // stretch of each passage is lit. Nothing in the text changes.
  const selectedWords = useMemo(
    () =>
      s.mode === 'swap' && !selection.empty && selection.range
        ? selectionWordRange(s.tokens, selection.range.start, selection.range.end)
        : null,
    [s.mode, selection.empty, selection.range, s.tokens],
  );
  const STRUCTURE_MAX_WORDS = 60;
  const [settled, setSettled] = useState<{ start: number; end: number } | null>(null);
  useEffect(() => {
    if (!selectedWords || selectedWords.words > STRUCTURE_MAX_WORDS) {
      setSettled(null);
      return undefined;
    }
    const t = setTimeout(
      () => setSettled({ start: selectedWords.start, end: selectedWords.end }),
      220,
    );
    return () => clearTimeout(t);
  }, [selectedWords?.start, selectedWords?.end, selectedWords?.words]);
  const settledNow =
    selectedWords &&
    settled &&
    settled.start === selectedWords.start &&
    settled.end === selectedWords.end
      ? settled
      : null;
  const structureQ = useStructure(
    settledNow
      ? {
          id: variant?.id ?? textId,
          revision: variant?.revision ?? 0,
          start: settledNow.start,
          end: settledNow.end,
          groupId: s.groupId,
        }
      : null,
  );
  const structure = settledNow ? structureQ.data : undefined;
  const passageExtras: PassageExtras | null = useMemo(
    () =>
      lemmaPin || structure?.matches.length
        ? { lemma: lemmaPin, pattern: patternSpans(structure?.matches) }
        : null,
    [lemmaPin, structure],
  );

  // ---- the phrase menu (right-click on a selected stretch): its structure, the similar ones, and steps through them
  const phraseShown = phraseOpen && s.mode === 'swap' && !selection.empty && selectedWords !== null;
  const phraseWords = useMemo(() => {
    if (!selectedWords) return [];
    if (structure?.pattern.length)
      return structure.pattern.map((w) => ({ text: w.text, pos: w.pos }));
    return s.tokens
      .filter(
        (t) => t.is_word && t.char_start >= selectedWords.start && t.char_end <= selectedWords.end,
      )
      .map((t) => ({ text: t.text, pos: t.pos ?? null }));
  }, [selectedWords?.start, selectedWords?.end, structure, s.tokens]);
  const phraseMatches = structure?.matches ?? [];
  useEffect(() => setPhraseStep(null), [selectedWords?.start, selectedWords?.end, phraseOpen]);
  useEffect(() => {
    if (s.mode !== 'swap' || selection.empty) setPhraseOpen(false);
  }, [s.mode, selection.empty]);
  useLayoutEffect(() => {
    const bounds = scrollEl.current?.getBoundingClientRect();
    const r = phraseShown ? sheetRef.current?.selectionRect() : null;
    if (!bounds || !r) {
      setPhraseAt(null);
      return;
    }
    const covered = effectsOpen ? EFFECTS_DRAWER_W : historyOpen ? HISTORY_SHEET_W : 0;
    const right = covered ? Math.min(bounds.right, window.innerWidth - covered) : bounds.right;
    const next = {
      anchor: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      bounds: { left: bounds.left, top: bounds.top, right, bottom: bounds.bottom },
    };
    setPhraseAt((old) => (old && JSON.stringify(old) === JSON.stringify(next) ? old : next));
  }, [
    phraseShown,
    selection.range?.start,
    selection.range?.end,
    layoutTick,
    zoom,
    effectsOpen,
    historyOpen,
  ]);
  const onContextPhrase = () => {
    setPanelOpen(false);
    setPhraseOpen((open) => !open);
  };
  const onPhraseStep = (dir: 1 | -1) => {
    const n = phraseMatches.length;
    if (!n) return;
    const next = phraseStep === null ? (dir === 1 ? 0 : n - 1) : (phraseStep + dir + n) % n;
    const m = phraseMatches[next] as (typeof phraseMatches)[number];
    setPhraseStep(next);
    setPassageFocus({
      chunk_id: m.chunk_id,
      start: m.char_start,
      end: m.char_end,
      nonce: Date.now(),
    });
    if (narrow) setPassagesOpen(true);
    else setSideCollapsed(false);
  };
  const phraseStepLabel = (() => {
    const m = phraseStep === null ? undefined : phraseMatches[phraseStep];
    if (!m) return null;
    const member = memberById.get(m.chunk_id);
    const said = member?.text.slice(m.char_start, m.char_end).replace(/\s+/g, ' ').trim();
    const where = member ? `${member.source_title} · #${member.rank}` : null;
    return [said ? `“${said}”` : null, where].filter(Boolean).join(' · ') || null;
  })();
  // The phrase menu closes on a click anywhere that is not the menu (a right-click on the selection toggles it itself).
  useEffect(() => {
    if (!phraseOpen) return undefined;
    const on = (e: PointerEvent) => {
      if (e.button > 2) return;
      const t = e.target;
      if (t instanceof Element && t.closest('.cmp-pp, [role="dialog"], [role="menu"]')) return;
      if (e.button === 2 && sheetRef.current?.editor?.state.selection.empty === false) return;
      setPhraseOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      setPhraseOpen(false);
      sheetRef.current?.focus();
    };
    window.addEventListener('pointerdown', on, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', on, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [phraseOpen]);

  // ---- pages and keys
  // The page last asked for while its flush is still running: quick Alt+Arrow presses build on it, and the last one wins.
  const wantedPage = useRef<number | null>(null);
  const goPage = async (i: number) => {
    const target = Math.max(0, Math.min(s.pageCount - 1, i));
    wantedPage.current = target;
    await flushEditor(); // typing still inside the debounce belongs to the page being left
    if (wantedPage.current !== target) return;
    wantedPage.current = null;
    s.setPageIndex(target);
    changeFocus(null);
  };
  /** Dialogs and menus close back onto the sheet, so the arrow keys keep working without a click. */
  const returnFocusToSheet = (e: Event) => {
    e.preventDefault();
    sheetRef.current?.focus();
  };
  const addBreakAt = async (at: number | null) => {
    if (at === null || at <= 0 || at >= s.fullText.length || breaks.includes(at)) {
      toast({
        title:
          s.mode === 'swap'
            ? 'A page break can’t go there. Focus a word with the arrow keys, or right-click one, first.'
            : 'A page break can’t go there. Put the cursor where the new page should start.',
      });
      return;
    }
    const ok = await s.setPageBreaks([...breaks, at].sort((a, b) => a - b));
    if (ok) toast({ title: 'Page break added.', tone: 'success' });
  };
  const addBreak = async () => {
    await flushEditor();
    await addBreakAt(s.mode === 'edit' ? (sheetRef.current?.caretChar() ?? null) : focusStart);
  };
  const removeBreak = async (offset: number) => {
    const ok = await s.setPageBreaks(breaks.filter((b) => b !== offset));
    if (ok) toastUndo('Page break removed.', () => void s.undo());
  };

  // Keys that belong to an open dialog, sheet or menu are not Compose's.
  const overlayOpen =
    effectsOpen ||
    historyOpen ||
    groupOpen ||
    renameOpen ||
    treatOpen ||
    revertOpen ||
    Boolean(s.conflict);
  /** A dialog that takes the screen: the word panel waits behind it (the Effects and History sheets are not one). */
  const modalOpen =
    groupOpen || themeOpen || renameOpen || treatOpen || revertOpen || Boolean(s.conflict);
  /** Only the (non-modal) Effects drawer is open: the sheet's zoom keys still work. */
  const effectsOnly =
    effectsOpen &&
    !(historyOpen || groupOpen || renameOpen || treatOpen || revertOpen || Boolean(s.conflict));
  useEffect(() => {
    const behindOverlay = (e: KeyboardEvent) =>
      overlayOpen ||
      (e.target instanceof Element &&
        e.target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null) ||
      document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"]') !== null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F11') {
        e.preventDefault();
        setFocusMode(!focusMode);
      } else if (e.key === 'Escape') {
        // Only when nothing else took the key (a popover, menu or dialog closing, a focused word clearing).
        if (focusMode && !e.defaultPrevented && !behindOverlay(e)) setFocusMode(false);
      } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        if (behindOverlay(e)) return;
        e.preventDefault();
        void goPage((wantedPage.current ?? s.pageIndex) + (e.key === 'ArrowRight' ? 1 : -1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusMode, overlayOpen, s.pageIndex, s.pageCount]);
  // Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z are the engine's one history, wherever the focus is (a button, a panel, the page body);
  // the shell's key router leaves them to a text box, an open dialog or menu. The Effects drawer is not a modal: it
  // sits beside the sheet, so they work with it open too.
  useEditKeys({
    undo: () => {
      if (overlayOpen && !effectsOnly) return false;
      void s.undo();
      return true;
    },
    redo: () => {
      if (overlayOpen && !effectsOnly) return false;
      void s.redo();
      return true;
    },
  });

  // ---- zoom: the sheet is laid out again at its zoom (CSS `zoom`), so its text stays sharp at every level
  /** Zooms about a viewport point (the pointer for the wheel, the middle of the sheet area for keys and buttons). */
  const applyZoom = useCallback(
    (next: number, at?: { x: number; y: number }) => {
      const sheet = sheetEl.current;
      const scroller = scrollEl.current;
      const old = zoomRef.current;
      const z = clampZoom(next);
      if (Math.abs(z - old) < 0.0005) return;
      let unit = { x: 0, y: 0 };
      let ax = 0;
      let ay = 0;
      if (sheet && scroller) {
        const sr = sheet.getBoundingClientRect();
        const cr = scroller.getBoundingClientRect();
        ax = at ? at.x : cr.left + cr.width / 2;
        ay = at ? at.y : cr.top + cr.height / 2;
        unit = { x: (ax - sr.left) / old, y: (ay - sr.top) / old };
      }
      zoomRef.current = z;
      zoomByText.set(textId, z);
      flushSync(() => setZoomState(z));
      if (sheet && scroller) {
        const sr = sheet.getBoundingClientRect();
        scroller.scrollLeft = scrollForAnchor({
          scroll: scroller.scrollLeft,
          sheetStart: sr.left,
          unit: unit.x,
          zoom: z,
          anchor: ax,
        });
        scroller.scrollTop = scrollForAnchor({
          scroll: scroller.scrollTop,
          sheetStart: sr.top,
          unit: unit.y,
          zoom: z,
          anchor: ay,
        });
      }
    },
    [textId],
  );
  const fitWidth = useCallback(() => {
    const sheet = sheetEl.current;
    const scroller = scrollEl.current;
    if (!sheet || !scroller) return;
    const cs = getComputedStyle(scroller);
    const room =
      scroller.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    const units = sheet.getBoundingClientRect().width / zoomRef.current;
    applyZoom(fitZoom(room, units));
    scroller.scrollLeft = 0;
  }, [applyZoom]);
  const zoomBy = useCallback(
    (dir: 1 | -1) => applyZoom(stepZoom(zoomRef.current, dir)),
    [applyZoom],
  );
  // Ctrl+wheel and a trackpad pinch (which arrives as Ctrl+wheel) zoom about the pointer; a plain wheel scrolls.
  useEffect(() => {
    const el = scrollEl.current;
    if (!ready || !el) return undefined;
    let raf = 0;
    let factor = 1;
    let at = { x: 0, y: 0 };
    const flush = () => {
      raf = 0;
      const f = factor;
      factor = 1;
      applyZoom(zoomRef.current * f, at);
    };
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      factor *= wheelFactor(e.deltaY, e.deltaMode);
      at = { x: e.clientX, y: e.clientY };
      if (!raf) raf = requestAnimationFrame(flush);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ready, applyZoom]);
  // Ctrl+= / Ctrl++ zoom in, Ctrl+- out, Ctrl+0 fits the width and Ctrl+1 is 100 %. While Compose is open these keys
  // zoom the sheet, not the interface size (the shell leaves them to the studios), as in the zine studio.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.shiftKey && e.key !== '+' && e.key !== '=') return;
      const t = e.target;
      // A field owns its keys, except in the Effects drawer: it opens with its first field focused and sits beside the
      // sheet, and these chords type nothing.
      if (
        t instanceof HTMLElement &&
        /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) &&
        !t.closest('.cmp-fx')
      )
        return;
      // The Effects drawer is not a modal: the sheet stays beside it, so zooming it (and not leaving for Sources on
      // Ctrl+1) works with the drawer open. Every other dialog, sheet and menu owns the keys.
      if (
        (overlayOpen && !effectsOnly) ||
        document.querySelector('[role="dialog"]:not(.cmp-fx), [role="alertdialog"]')
      )
        return;
      if (e.key === '=' || e.key === '+') zoomBy(1);
      else if (e.key === '-' || e.key === '_') zoomBy(-1);
      else if (e.key === '0') fitWidth();
      else if (e.key === '1') applyZoom(1);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, [overlayOpen, effectsOnly, zoomBy, fitWidth, applyZoom]);

  // ---- the word panel closes on a click (left or right) anywhere that is not a word or the panel
  useEffect(() => {
    if (!panelOpen) return undefined;
    const on = (e: PointerEvent) => {
      if (e.button > 2) return;
      const t = e.target;
      if (
        t instanceof Element &&
        t.closest(
          '.cmp-wp, [data-testid="compose-word-panel"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
        )
      )
        return;
      // A word: the sheet decides (cycle, switch or close). Editing never cycles, so a left click there just closes.
      if (!(s.mode === 'edit' && e.button === 0) && sheetRef.current?.wordAt(e.clientX, e.clientY))
        return;
      setPanelOpen(false);
    };
    window.addEventListener('pointerdown', on, true);
    return () => window.removeEventListener('pointerdown', on, true);
  }, [panelOpen, s.mode]);

  // ---- paper: saved with the composition (the Original keeps a local choice until its first change makes a variant)
  const storedPaper = readPaper(variant?.format.block.paper);
  const paper = paperDraft ? paperDraft.paper : storedPaper;
  const setPaper = useCallback(
    async (next: PaperSetting | null) => {
      if (!s.variantId) {
        setPaperDraft({ paper: next });
        return;
      }
      setPaperSaving(true);
      try {
        await flushEditor();
        const ok = await s.format({ block: { paper: next } });
        if (ok) setPaperDraft(null);
      } finally {
        setPaperSaving(false);
      }
    },
    [s.variantId, s.format, flushEditor],
  );
  useEffect(() => {
    if (s.variantId && variant && paperDraft) void setPaper(paperDraft.paper);
  }, [s.variantId, variant?.id]);

  const togglePassages = () => {
    if (narrow) setPassagesOpen((o) => !o);
    else setSideCollapsed((c) => !c);
  };
  const setMode = (m: 'swap' | 'edit') => {
    void (async () => {
      await flushEditor();
      s.setMode(m);
      changeFocus(null);
      setSelection({ empty: true, rect: null, range: null });
      setTypeHint(false);
    })();
  };
  const hintTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(hintTimer.current), []);
  /** A letter typed on the read-only sheet: say what to do, with the switch to hand. */
  const showTypeHint = () => {
    setTypeHint(true);
    clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setTypeHint(false), 6000);
  };

  // ---- the word panel's actions (the current word is the panel's word)
  const focusMark = focusToken ? markAt(focusToken.char_start) : undefined;
  const focusMember = focusMark?.chunk_id ? memberById.get(focusMark.chunk_id) : undefined;
  const onPanelStep = (dir: 1 | -1) => {
    if (focusHit) onCycle(focusHit, dir);
  };
  const onPanelRevert = () => {
    if (focusMark) void s.revertWord(focusMark);
  };
  const onPanelSource = () => {
    if (
      !focusMark?.chunk_id ||
      focusMark.chunk_char_start === null ||
      focusMark.chunk_char_end === null
    )
      return;
    setPassageFocus({
      chunk_id: focusMark.chunk_id,
      start: focusMark.chunk_char_start,
      end: focusMark.chunk_char_end,
      nonce: Date.now(),
    });
    if (narrow) setPassagesOpen(true);
    else setSideCollapsed(false);
  };
  const onPanelBreak = () => {
    if (focusToken) void addBreakAt(focusToken.char_start);
  };
  const onHistoryPick = (c: Change) => {
    if (!c.chunk_id || c.chunk_char_start === null || c.chunk_char_end === null) return;
    setPassageFocus({
      chunk_id: c.chunk_id,
      start: c.chunk_char_start,
      end: c.chunk_char_end,
      nonce: Date.now(),
    });
    if (narrow) {
      setHistoryOpen(false);
      setPassagesOpen(true);
    } else setSideCollapsed(false);
  };

  const overflow: MenuAction[] = [
    {
      id: 'save',
      label: 'Save as variant',
      icon: 'save',
      disabledReason: variant ? undefined : 'Change a word first',
    },
    {
      id: 'rename',
      label: 'Rename variant…',
      icon: 'edit',
      disabledReason: variant ? undefined : 'Change a word first',
    },
    {
      id: 'zine',
      label: 'Add to zine…',
      icon: 'zines',
      separatorBefore: true,
      disabledReason: variant ? undefined : 'Change a word first',
    },
    { id: 'export', label: 'Export as text', icon: 'download' },
    {
      id: 'revert',
      label: 'Revert whole text',
      icon: 'undo',
      separatorBefore: true,
      disabledReason: variant?.can_undo ? undefined : 'Nothing has changed yet',
    },
  ];
  const onOverflow = (id: string) => {
    if (id === 'save')
      void s
        .saveAsNew()
        .then((v) => v && toast({ title: 'Saved as a new variant.', tone: 'success' }));
    else if (id === 'rename') {
      setRenameValue(variant?.name ?? '');
      setRenameOpen(true);
    } else if (id === 'zine' && variant) {
      const variantId = variant.id;
      // the zine pins the version it is given, so both the typing and the effect just chosen are stored first
      void flushEditor()
        .then(() => s.flushEffects())
        .then(() => navigate(`/zines?addVariant=${variantId}`));
    } else if (id === 'export') {
      void flushEditor().then(() => {
        downloadText(
          `${(text?.title ?? 'text').replace(/[^\p{L}\p{N}]+/gu, '-')}.txt`,
          s.latestText(),
        );
        toast({ title: 'Exported the text as a .txt file.', tone: 'success' });
      });
    } else if (id === 'revert') setRevertOpen(true);
  };
  /** Revert after the confirmation. Its Undo targets this very revert by its change id, whatever happens meanwhile. */
  const doRevert = () => {
    void s.revertWhole().then((change) => {
      if (change) toastUndo('Reverted the whole text.', () => s.undoChange(change.id));
    });
  };
  const changeCount = s.changes.filter(
    (c) => c.kind !== 'undo' && c.kind !== 'redo' && !c.undone,
  ).length;

  const commands = [
    {
      id: 'compose.effects',
      title: 'Effects…',
      section: 'Compose',
      icon: 'palette' as const,
      shortcut: 'Mod+E',
      run: () => setEffectsOpen((o) => !o),
    },
    {
      id: 'compose.passages',
      title: 'Show or hide passages',
      section: 'Compose',
      icon: 'panel-right' as const,
      shortcut: 'Mod+P',
      run: togglePassages,
    },
    {
      id: 'compose.history',
      title: 'History',
      section: 'Compose',
      icon: 'clock' as const,
      run: () => setHistoryOpen(true),
    },
    {
      id: 'compose.mode.swap',
      title: 'Swap words',
      section: 'Compose',
      icon: 'swap' as const,
      run: () => setMode('swap'),
    },
    {
      id: 'compose.mode.edit',
      title: 'Edit text',
      section: 'Compose',
      icon: 'edit' as const,
      run: () => setMode('edit'),
    },
    {
      id: 'compose.swapsides',
      title: 'Swap the sides',
      section: 'Compose',
      icon: 'swap' as const,
      run: () => setSwapped(!swapped),
    },
    {
      id: 'compose.undo',
      title: 'Undo',
      section: 'Compose',
      icon: 'undo' as const,
      run: () => void s.undo(),
    },
    {
      id: 'compose.redo',
      title: 'Redo',
      section: 'Compose',
      icon: 'redo' as const,
      run: () => void s.redo(),
    },
    {
      id: 'compose.focus',
      title: 'Focus mode',
      section: 'Compose',
      icon: 'sun' as const,
      run: () => setFocusMode(!focusMode),
    },
  ];

  const header = {
    title: text?.title ?? 'Compose',
    subtitle: text
      ? `${variant ? variant.name : 'Original'}${s.group ? ` · ${s.group.name}` : ''}`
      : 'Loading the text',
  };

  // ---- loading and error states (the tab bar stays, so the other texts are one click away)
  const tabBar = (
    <nav className="cmp-tabs" aria-label="Open texts">
      {tabs.map((t) => (
        <span key={t.textId} className={cx('cmp-tab', t.textId === textId && 'is-on')}>
          <button
            type="button"
            aria-current={t.textId === textId ? 'page' : undefined}
            className="cmp-tab__btn"
            onClick={() => navigate(`/compose/${t.textId}`)}
          >
            {t.title}
          </button>
          <IconButton
            icon="close"
            size="sm"
            label={`Close ${t.title}`}
            onClick={() => {
              const next = closeTab(t.textId);
              if (t.textId === textId) navigate(next ? `/compose/${next.textId}` : '/texts');
            }}
          />
        </span>
      ))}
      <Tooltip content="Open another text">
        <IconButton
          icon="plus"
          size="sm"
          label="Open another text"
          onClick={() => navigate('/texts')}
        />
      </Tooltip>
    </nav>
  );
  if (s.textError || (s.variantId && !variant && s.variantError)) {
    return (
      <ScreenFrame
        header={{ title: text?.title ?? 'Compose' }}
        studio
        documentName={text?.title ?? 'Compose'}
        commands={commands}
      >
        <div className="cmp" data-testid="compose-error">
          {tabBar}
          <ErrorState
            title={textGone ? 'This text was deleted' : undefined}
            message={
              textGone
                ? 'Its tab is closing and the next one opens.'
                : s.textError
                  ? 'The text could not be opened. Check the engine is running, then try again.'
                  : 'This variant could not be opened. Try again, or pick another variant.'
            }
            onRetry={textGone ? undefined : s.retryLoad}
          />
        </div>
      </ScreenFrame>
    );
  }
  if (!ready || !text) {
    return (
      <ScreenFrame
        header={header}
        studio
        documentName={text?.title ?? 'Compose'}
        commands={commands}
      >
        <div className="cmp">
          {tabBar}
          <div
            className="cmp-loading"
            aria-busy="true"
            aria-label="Loading the text"
            data-testid="compose-loading"
          >
            <Skeleton height={36} width="40%" />
            <Skeleton height={320} />
          </div>
        </div>
      </ScreenFrame>
    );
  }

  const bound = s.bound;
  // The bar's labels appear only where they fit; below that the actions are icons with tooltips and shortcuts.
  const roomyBar = barLevel >= 2;
  const compactBar = barWidth > 0 && barLevel === 0;
  const loadNotice =
    s.lexiconError || s.changesError ? (
      <div className="cmp-notice" role="alert">
        <span>
          {s.lexiconError
            ? 'The candidate words could not be loaded, so swapping is unavailable.'
            : 'The change history could not be loaded.'}
        </span>
        <Button size="sm" variant="secondary" icon="refresh" onClick={s.retryLoad}>
          Retry
        </Button>
      </div>
    ) : null;
  const canRevert = Boolean(variant?.can_undo);
  const selectOptions = [
    { value: '__original', label: 'Original' },
    ...text.variants.map((v) => ({ value: v.id, label: v.name })),
    { value: '__new', label: '+ New variant' },
  ];
  const notes =
    s.effects.marks.citations === 'notes' &&
    (s.effects.marks.style === 'cite_sup' || s.effects.marks.style === 'cite_sub');
  const noteMarks: MarkLike[] = pageMarks.map((m) => {
    const mem = m.chunk_id ? memberById.get(m.chunk_id) : undefined;
    return {
      start: m.start,
      end: m.end,
      original: m.original,
      current: m.current,
      index: m.index,
      pos: m.pos,
      source: mem ? `${mem.source_title} · #${mem.rank}` : undefined,
    };
  });

  const paperBox = paper ? paperPx(paper) : null;
  const sheetStyle = {
    ...sheetScope,
    zoom: zoom === 1 ? undefined : zoom,
    ...(paperBox ? { '--cmp-paper-w': `${paperBox.w}px`, '--cmp-paper-h': `${paperBox.h}px` } : {}),
    ...(view ? { '--cmp-view-w': `${view.w}px`, '--cmp-view-h': `${view.h}px` } : {}),
  } as CSSProperties;
  const sheet = (
    <div
      className="cmp-scroll"
      data-testid="compose-scroll"
      ref={scrollEl}
      // Shift+F10 where the browser does not turn it into a context menu itself (macOS, tests).
      onKeyDown={s.mode === 'swap' ? contextMenuKeyDown : undefined}
    >
      <div className="cmp-stage" ref={stageEl}>
        <div
          className="cmp-sheet fx-scope"
          ref={sheetEl}
          data-testid="compose-sheet"
          data-paper={paper ? paper.size : undefined}
          data-orientation={paper ? paper.orientation : undefined}
          data-zoom={zoom.toFixed(3)}
          style={sheetStyle}
        >
          <ComposeEditor
            ref={sheetRef}
            docKey={docKey}
            pageBase={pageBase}
            pageText={pageText}
            runs={s.runs}
            block={blockLive}
            marks={pageMarks}
            effect={s.effects.marks}
            context={ctx}
            tokens={s.tokens}
            mode={s.mode}
            focusStart={focusStart}
            hoverRange={hoverRange}
            pending={s.pending}
            label={`${text.title}, ${variant ? variant.name : 'Original'}, page ${s.pageIndex + 1}`}
            onCycle={onCycle}
            onFocusStart={changeFocus}
            onHoverWord={onHoverWord}
            onContextWord={onContextWord}
            onContextPhrase={onContextPhrase}
            onUndo={() => void s.undo()}
            onRedo={() => void s.redo()}
            onEditText={s.editText}
            onFormat={s.format}
            onSelection={setSelection}
            onEditorReady={setEditor}
            onTypeHint={showTypeHint}
          />
          {notes ? <CitationNotes marks={noteMarks} /> : null}
        </div>
      </div>
    </div>
  );

  /** The passages pane is on screen (not focus mode, and in the narrow split not closed). */
  const passagesShown = !focusMode && (narrow ? passagesOpen : !sideCollapsed);
  const structureStatus =
    s.mode === 'swap' && !selection.empty && selectedWords ? (
      <StructureStatus
        pattern={structure?.pattern ?? null}
        matches={structure?.matches.length ?? 0}
        checked={structure?.checked ?? 0}
        loading={Boolean(settledNow) && structureQ.isPending}
        needsGroup={Boolean(structure?.needs_group)}
        tooLong={selectedWords.words > STRUCTURE_MAX_WORDS}
      />
    ) : null;
  const passages = (
    <PassagesPanel
      group={s.group}
      loading={Boolean(s.groupId) && !s.group && !s.groupError}
      error={Boolean(s.groupError)}
      onRetry={s.retryLoad}
      lexicon={s.lexicon}
      marks={s.marks}
      changes={s.changes}
      hover={s.hover}
      extras={passageExtras}
      status={passagesShown ? structureStatus : null}
      effect={s.effects.passages}
      context={ctx}
      focus={passageFocus}
      onChooseGroup={() => setGroupOpen(true)}
    />
  );

  return (
    <ScreenFrame header={header} studio documentName={text.title} commands={commands}>
      <div
        className={cx('cmp', focusMode && 'cmp--focus')}
        data-testid="compose"
        data-swapped={swapped || undefined}
        data-fx-open={effectsOpen || undefined}
      >
        <InkFilters />
        {!focusMode ? (
          <>
            {tabBar}
            <div
              className="cmp-bar"
              role="toolbar"
              aria-label="Compose"
              ref={barRef}
              data-tight={barLevel < 3 || undefined}
            >
              <Select
                label="Variant"
                size="sm"
                className="cmp-variant"
                value={s.variantId ?? '__original'}
                options={selectOptions}
                onValueChange={(v) => {
                  void flushEditor().then(() => {
                    if (v === '__new') void s.newVariant();
                    else s.selectVariant(v === '__original' ? null : v);
                    changeFocus(null);
                  });
                }}
              />
              <GroupSelector
                groups={groupsQ.data ?? []}
                loading={groupsQ.isPending}
                current={s.group}
                bound={bound}
                variantName={variant?.name ?? 'This variant'}
                onChoose={(id) => s.chooseGroup(id)}
                open={groupOpen}
                onOpenChange={setGroupOpen}
              />
              <Segmented
                label="Mode"
                size="sm"
                value={s.mode}
                onValueChange={(m) => setMode(m)}
                options={[
                  { value: 'swap', label: 'Swap words', icon: 'swap', iconOnly: compactBar },
                  { value: 'edit', label: 'Edit text', icon: 'edit', iconOnly: compactBar },
                ]}
              />
              <span className="cmp-bar__spacer" />
              <ToolGroup label="History">
                <ToolButton
                  icon="undo"
                  label="Undo"
                  shortcut="Mod+Z"
                  labelled={false}
                  small={compactBar}
                  disabledReason={canRevert ? undefined : 'Nothing to undo'}
                  onClick={() => void s.undo()}
                />
                <ToolButton
                  icon="redo"
                  label="Redo"
                  shortcut="Mod+Shift+Z"
                  labelled={false}
                  small={compactBar}
                  disabledReason={variant?.can_redo ? undefined : 'Nothing to redo'}
                  onClick={() => void s.redo()}
                />
                <ToolButton
                  icon="clock"
                  label="History"
                  labelled={roomyBar}
                  small={compactBar}
                  onClick={() => setHistoryOpen(true)}
                />
              </ToolGroup>
              <ToolGroup label="Effects and theme">
                <ToolButton
                  icon="palette"
                  label="Effects"
                  shortcut="Mod+E"
                  labelled={roomyBar}
                  small={compactBar}
                  pressed={effectsOpen}
                  onClick={() => setEffectsOpen((o) => !o)}
                />
                <ThemePanel
                  steering={steering}
                  hasGroup={Boolean(s.group)}
                  variant={
                    variant
                      ? { id: variant.id, revision: variant.revision, swaps: s.marks.length }
                      : null
                  }
                  open={themeOpen}
                  onOpenChange={setThemeOpen}
                  labelled={barLevel >= 3}
                  small={compactBar}
                  onCloseAutoFocus={returnFocusToSheet}
                />
              </ToolGroup>
              <ToolGroup label="Passages">
                <ToolButton
                  icon="panel-right"
                  label="Passages"
                  shortcut="Mod+P"
                  labelled={roomyBar}
                  small={compactBar}
                  pressed={narrow ? passagesOpen : !sideCollapsed}
                  onClick={togglePassages}
                />
                <ToolButton
                  icon="swap"
                  label="Swap sides"
                  labelled={roomyBar}
                  small={compactBar}
                  pressed={swapped}
                  onClick={() => setSwapped(!swapped)}
                />
              </ToolGroup>
              <ToolGroup label="Focus">
                <ToolButton
                  icon="sun"
                  label="Focus"
                  shortcut="F11"
                  labelled={roomyBar}
                  small={compactBar}
                  onClick={() => setFocusMode(true)}
                />
              </ToolGroup>
              <ToolGroup label="More">
                <OverflowMenu
                  actions={overflow}
                  onAction={onOverflow}
                  label="More Compose actions"
                />
              </ToolGroup>
            </div>
          </>
        ) : (
          <div className="cmp-focusbar">
            <Segmented
              label="Mode"
              size="sm"
              value={s.mode}
              onValueChange={(m) => setMode(m)}
              options={[
                { value: 'swap', label: 'Swap words', icon: 'swap' },
                { value: 'edit', label: 'Edit text', icon: 'edit' },
              ]}
            />
            <Button size="sm" variant="ghost" icon="sun" onClick={() => setFocusMode(false)}>
              Leave focus
            </Button>
          </div>
        )}
        {s.mode === 'edit' && !focusMode ? (
          <div className="cmp-format" data-testid="compose-formatbar">
            <FormatBar editor={editor} presets={BODY_ONLY} defaultFontSize={s.block.size ?? 18} />
          </div>
        ) : null}
        <div className="cmp-body" data-testid="compose-body">
          {loadNotice}
          {/* One SplitView in every mode, so the sheet is never remounted: focus mode only collapses and hides the
              side pane. A remount re-created the editor under a measuring effect still bound to the old nodes. */}
          <SplitView
            key={narrow ? 'narrow' : 'wide'}
            id={narrow ? 'compose-narrow' : 'compose'}
            className={cx(focusMode && 'cmp-split--focus')}
            main={sheet}
            side={passages}
            swapped={swapped}
            collapsed={focusMode || (narrow ? !passagesOpen : sideCollapsed)}
            onCollapsedChange={(c) => {
              if (focusMode) return; // the collapse is the mode's, not the reader's choice
              if (narrow) setPassagesOpen(!c);
              else setSideCollapsed(c);
            }}
            sideDefaultSize={narrow ? '300px' : '380px'}
            sideMinSize={narrow ? '260px' : '320px'}
            sideMaxSize="55%"
            mainMinSize={narrow ? '380px' : '420px'}
            mainLabel="Text"
            sideLabel="Passages"
          />
          {steerBusy ? (
            <div
              className="cmp-steer-busy"
              role="status"
              aria-live="polite"
              data-testid="compose-steer-busy"
            >
              <Skeleton width={48} height={10} />
              <span>
                Finding words that lean toward{steering.name ? ` “${steering.name}”` : ' the theme'}
                …
              </span>
            </div>
          ) : null}
          {typeHint ? (
            <div className="cmp-hint" role="status" data-testid="compose-type-hint">
              {/* eslint-disable-next-line speculate/sentence-case -- "Edit text" is the name of the mode */}
              <span>Switch to Edit text to type.</span>
              <Button size="sm" variant="secondary" icon="edit" onClick={() => setMode('edit')}>
                Edit text
              </Button>
            </div>
          ) : null}
        </div>
        {!focusMode ? (
          <div className="cmp-foot">
            <PageStrip
              pages={s.pages.length ? s.pages : [s.page]}
              index={s.pageIndex}
              breaks={breaks}
              onGo={(i) => void goPage(i)}
              onAddBreak={() => void addBreak()}
              onRemoveBreak={(o) => void removeBreak(o)}
              compact={narrow}
              addHint={
                s.mode === 'swap'
                  ? 'Starts a new page at the word you focused with the arrow keys, or right-clicked.'
                  : 'Starts a new page at the cursor.'
              }
            />
            <ViewControls
              zoom={zoom}
              onZoom={(z) => applyZoom(z)}
              onStep={zoomBy}
              onFit={fitWidth}
              paper={paper}
              onPaper={(p) => void setPaper(p)}
              saving={paperSaving}
              compact={narrow}
            />
          </div>
        ) : null}
        {phraseShown && selectedWords ? (
          <PhrasePanel
            anchor={phraseAt?.anchor ?? null}
            bounds={phraseAt?.bounds ?? null}
            words={phraseWords}
            matches={phraseMatches.length}
            checked={structure?.checked ?? 0}
            loading={Boolean(settledNow) && structureQ.isPending}
            needsGroup={Boolean(structure?.needs_group)}
            tooLong={selectedWords.words > STRUCTURE_MAX_WORDS}
            step={phraseStep}
            stepLabel={phraseStepLabel}
            stepDisabledReason={
              phraseMatches.length === 0
                ? 'No similar structure was found'
                : focusMode
                  ? 'Leave focus mode to see the passages'
                  : undefined
            }
            hidden={modalOpen}
            onStep={onPhraseStep}
            onBreak={() => void addBreakAt(selectedWords.start)}
            onClose={() => {
              setPhraseOpen(false);
              sheetRef.current?.focus();
            }}
          />
        ) : null}
        {panelShown && focusToken ? (
          <WordPanel
            anchor={panelAt?.anchor ?? null}
            bounds={panelAt?.bounds ?? null}
            word={focusToken.text}
            pos={stripPos}
            forms={stripForms}
            cycle={s.lastCycle && s.lastCycle.start === focusToken.char_start ? s.lastCycle : null}
            original={focusMark?.original ?? null}
            source={focusMember}
            sourceCard={
              focusMode && focusMember && focusMark ? (
                <SourcePassageCard
                  member={focusMember}
                  lexicon={s.lexicon}
                  marks={s.marks}
                  changes={s.changes}
                  effect={s.effects.passages}
                  context={ctx}
                  focus={passageFocus}
                />
              ) : undefined
            }
            treatDisabledReason={
              focusMark ? 'A swapped word keeps the part of speech it was swapped as' : undefined
            }
            hidden={modalOpen}
            language={{
              query: wordQuery,
              open: langOpen,
              onOpenChange: setLangOpen,
              keepForm: s.keepForm,
              onKeepForm: s.setKeepForm,
              lemmaPinned: lemmaPin !== null,
              onLemma: setLemmaPin,
              onForm: (form) => {
                playInteraction();
                s.choose(focusToken, form, 'forms');
              },
              onPick: (form) => {
                // The word it already is: nothing to swap, and nothing to complain about.
                if (form === focusToken.text) return;
                playInteraction();
                s.choose(focusToken, form, 'list');
              },
              onListClosed: returnFocusToSheet,
              steer: steering.steer ? { input: steering.steer, ...steerNote! } : null,
            }}
            steering={steerNote}
            busy={steerBusy}
            onClose={() => {
              setPanelOpen(false);
              sheetRef.current?.focus();
            }}
            onStep={onPanelStep}
            onRevert={onPanelRevert}
            onSource={onPanelSource}
            onTreat={() => setTreatOpen(true)}
            onBreak={onPanelBreak}
          />
        ) : null}
        <div className="sp-sr-only" role="status" aria-live="polite" data-testid="compose-live">
          {s.announcement}
        </div>
      </div>

      <ConfirmDialog
        open={revertOpen}
        onOpenChange={setRevertOpen}
        title="Revert the whole text?"
        description={`This undoes ${changeCount === 1 ? 'the 1 change' : `all ${changeCount} changes`} in “${variant?.name ?? 'this variant'}” and removes the formatting too (bold, italics, colours, sizes), returning the text to the original. Undo restores it straight after.`}
        confirmLabel="Revert whole text"
        onConfirm={doRevert}
      />
      <EffectsDrawer
        open={effectsOpen}
        onOpenChange={setEffectsOpen}
        config={s.effects}
        onChange={s.setEffects}
        block={blockLive}
        onBlockChange={changeBlock}
        context={ctx}
        sample={sample}
        passageSample={passageSample}
      />
      <HistorySheet
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        group={s.group}
        bound={bound}
        databaseTitle={dbQ.data?.title ?? ''}
        changes={s.changes}
        authors={text.authors}
        onPick={onHistoryPick}
        onRevertAll={() => setRevertOpen(true)}
        canRevert={canRevert}
      />
      <ConflictDialog
        open={Boolean(s.conflict)}
        variantName={variant?.name ?? 'This variant'}
        boundName={
          groupsQ.data?.find((g) => g.id === s.conflict?.boundGroupId)?.name ??
          s.group?.name ??
          'its group'
        }
        wantedName={
          groupsQ.data?.find((g) => g.id === s.conflict?.wantedGroupId)?.name ?? 'the other group'
        }
        onCloseAutoFocus={returnFocusToSheet}
        onCancel={s.clearConflict}
        onCreate={() => {
          const gid = s.conflict?.wantedGroupId;
          s.clearConflict();
          if (gid) void s.createVariantWithGroup(gid);
        }}
      />
      <Dialog
        open={renameOpen}
        onOpenChange={setRenameOpen}
        title="Rename variant"
        size="sm"
        onCloseAutoFocus={returnFocusToSheet}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenameOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabledReason={renameValue.trim() ? undefined : 'Type a name'}
              onClick={() => {
                void s.renameVariant(renameValue.trim());
                setRenameOpen(false);
              }}
            >
              Rename
            </Button>
          </>
        }
      >
        <input
          className="cmp-fx__input"
          aria-label="Variant name"
          value={renameValue}
          maxLength={80}
          onChange={(e) => setRenameValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && renameValue.trim()) {
              void s.renameVariant(renameValue.trim());
              setRenameOpen(false);
            }
          }}
        />
      </Dialog>
      {focusHit ? (
        <TreatAsDialog
          open={treatOpen}
          word={focusHit.token.text}
          current={focusHit.token.pos}
          automatic={
            (focusHit.token as Token & { auto_pos?: string }).auto_pos ?? focusHit.token.pos
          }
          hasOverride={Boolean(focusHit.token.pos_override)}
          onOpenChange={setTreatOpen}
          onCloseAutoFocus={returnFocusToSheet}
          onPick={(pos: PosChoice | null) => void s.posOverride(focusHit.token.char_start, pos)}
        />
      ) : null}
    </ScreenFrame>
  );
}
