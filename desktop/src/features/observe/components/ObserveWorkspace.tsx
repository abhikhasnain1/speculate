import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useChunk,
  useDatabases,
  useGroup,
  useGroups,
  useKeywords,
  useLabelScores,
  useLabels,
  useMap,
  useRegions,
  useMapEdges,
  useSources,
} from '../../../api/queries';
import type {
  Database,
  Group,
  Hit,
  MapGrouping,
  MustContain,
  ThemeSpec,
  QuerySpec,
  RegionItem,
  SavedLabel,
} from '../../../api/types';
import { navigate } from '../../../app/router';
import { useCommands } from '../../../shell';
import { useRecordRecent } from '../../../shell/api';
import {
  Button,
  EmptyState,
  IconButton,
  ErrorState,
  Menu,
  Popover,
  Segmented,
  Select,
  Skeleton,
  Switch,
  isTextEntry,
  toast,
  type HeaderSpec,
  type MenuAction,
} from '../../../ui';
import { useAddCell, useObserveQuery } from '../api';
import { ScreenFrame } from '../adapter';
import {
  displayQuery,
  firstWords,
  friendlyQuery,
  locationText,
  pageText,
  plural,
  scoreLabel,
  scoreText,
  weakMatchNotice,
} from '../lib/format';
import { openBlocker, readiness } from '../lib/dbStatus';
import { buildOptions, optionLabels, optionsSummary } from '../../embed/options';
import { observeRoute } from '../lib/session';
import { prefersReducedMotion, useElementSize, useResolvedTheme } from '../lib/hooks';
import { indexOfChunk, normaliseMap } from '../lib/mapData';
import { defaultGroupName, shortQuery } from '../lib/names';
import { display, signature, validate } from '../lib/query';
import type { CellConfig } from '../lib/compare';
import { useHistoryStore } from '../historyStore';
import {
  historyKey,
  type HistoryEntry,
  type HistoryExample,
  type Restorable,
} from '../lib/history';
import { openChooser, useObserveStore, type ExamplePassage } from '../store';
import type { ExplorerSession, ObserveView, SavedCamera } from '../lib/session';
import { storableSpec } from '../lib/session';
import { DEFAULT_THEME_SESSION, type ThemeSession } from '../lib/themeWords';
import { useAxisWords, useBuildVocabulary, useThemeVocabulary } from '../themeApi';
import { ThemeWordsPanel } from './ThemeWordsPanel';
import {
  detailColourLabel,
  fieldColour,
  fieldOfColour,
  sanitiseColourBy,
  type ColourBy,
  type PointColours,
} from '../lib/colourBy';
import { FilterBar } from '../filters/FilterBar';
import { FiltersPanel } from '../filters/FiltersPanel';
import { toggleValue, requiredWords, restrictionNote, isActive } from '../filters/algebra';
import {
  buildScheme,
  EACH_YEAR,
  colourable,
  dimmedPoints,
  eachYearFields,
  neutralColours,
  pointColoursOf,
} from '../filters/colourScheme';
import { useObserveFilters } from '../filters/useObserveFilters';
import { CompareGrid } from './CompareGrid';
import type { HoverInfo } from './HoverCard';
import { polesOf } from '../lib/axis3d';
import { Legend } from './Legend';
import { LabelsSection } from './LabelsSection';
import { SaveLabelDialog, type LabelDialogMode } from './SaveLabelDialog';
import {
  bandColours,
  bandCounts,
  labelPointColours,
  mergeDim,
  ordinal,
  thresholdDim,
  type ActiveLabel,
} from '../lib/labels';
import { MapAppearanceButton } from './MapAppearance';
import { LayoutSwitch } from './LayoutSwitch';
import { ThemeSwitch } from './ThemeSwitch';
import { useLayoutChoice } from '../layoutStore';
import { useMapStyle } from '../lib/useMapStyle';
import { HistoryControls } from './QueryHistory';
import { MapView2D, visibleLanes } from './MapView2D';
import { MapView3DGuarded, type MapViewHandle } from './MapView3D';
import { MapViewOverviewGuarded } from './MapViewOverview';
import { MapViewAxis } from './MapViewAxis';
import { MapJobCard } from './MapJobCard';
import { RegionLegend } from './RegionLegend';
import {
  membersOf,
  prepareRegions,
  regionName,
  regionPointColours,
  regionSpec,
  withGrouping,
  selectedRegion as chosenRegion,
} from '../lib/regions';
import type { CardHit } from './PassageCard';
import { PassagesPanel } from './PassagesPanel';
import { DistinctiveWords } from './DistinctiveWords';
import { MissingRegions } from './MissingRegions';
import { missingRegions, regionPresence } from '../lib/presence';
import {
  activePicks,
  isSearchResults,
  keywordSelection,
  NO_SELECTION_NOTE,
  mustFromPicks,
  selectionLabel,
  showWordsNote,
  togglePick,
} from '../lib/words';
import { QueryBar, type QueryBarHandle } from './QueryBar';
import type { SaveContext } from './SaveGroupDialog';
import { useSaveAndCompose } from '../lib/useSaveAndCompose';

/** The viewer toolbar width from which the arrangement switch shows both phrases; from the lower one, the chosen one. */
const SWITCH_WORDS_W = 600;
const SWITCH_SELECTED_W = 450;
/**
 * The viewer toolbar width from which the Group by theme switch has its own labelled place in the toolbar, and from
 * which it adds its plain-words aside. Narrower, it is an icon among the view controls.
 */
const THEME_SWITCH_W = 1000;
const THEME_ASIDE_W = 1100;
/** Below this the toolbar can no longer hold its controls on one row (125 % interface size at the smallest window): it wraps. */
const TOP_NOWRAP_W = 370;
const WAIT_REASON = 'Wait for the new results to finish loading';

export interface WorkspaceProps {
  /** The database to explore; absent in Compare mode opened from the chooser. */
  dbId?: string;
  groupId?: string;
  initialSpec?: QuerySpec;
  mode: 'explore' | 'compare';
  from?: string;
  /** The `?query=` value in the link could not be read as a query. */
  badQuery?: boolean;
}

function chunkingLabel(db: Database): string {
  return db.chunking.mode === 'paragraph' ? 'Paragraphs' : `${db.chunking.size}-sentence chunks`;
}

export function ObserveWorkspace(props: WorkspaceProps) {
  const { dbId, groupId, mode } = props;
  const dbs = useDatabases();
  const groups = useGroups();
  const databases = dbs.data ?? [];
  const groupList = groups.data ?? [];
  const db = databases.find((d) => d.id === dbId);
  /** A database whose embedding failed part way can still be explored when the person insists. */
  const [openAnyway, setOpenAnyway] = useState('');

  // Where Observe is, so a return to it from another space lands here.
  useEffect(() => {
    if (mode === 'compare' || (dbId && db))
      useObserveStore.getState().rememberRoute(observeRoute({ dbId, groupId, mode }));
  }, [mode, dbId, groupId, Boolean(db)]);

  const qs = (m: 'explore' | 'compare') => {
    const base = dbId ? `/observe/${dbId}` : '/observe';
    const params = new URLSearchParams();
    if (m === 'compare') params.set('mode', 'compare');
    if (m === 'explore' && groupId) params.set('group', groupId);
    return params.toString() ? `${base}?${params}` : base;
  };

  const header: HeaderSpec = {
    title: 'Observe',
    subtitle:
      mode === 'compare'
        ? 'Compare what different queries, databases and models retrieve'
        : db
          ? `${db.title} \u00b7 ${db.model} \u00b7 ${chunkingLabel(db)} \u00b7 ${plural(db.chunk_count, 'passage')}`
          : 'Search a database by meaning and see where the passages sit',
    extra: (
      <div className="sp-obs-headextra">
        {props.from === 'compose' ? (
          <Button size="sm" variant="ghost" icon="arrow-left" onClick={() => window.history.back()}>
            Back to Compose
          </Button>
        ) : null}
        {dbId && mode === 'explore' ? (
          <IconButton
            icon="databases"
            label="Choose another database"
            size="sm"
            onClick={() => openChooser()}
            data-testid="choose-database"
          />
        ) : null}
        {dbId || mode === 'compare' ? (
          <Segmented<'explore' | 'compare'>
            label="Observe mode"
            size="sm"
            value={mode}
            onValueChange={(m) =>
              m === 'compare'
                ? navigate(qs('compare'))
                : dbId
                  ? navigate(qs('explore'))
                  : openChooser()
            }
            options={[
              { value: 'explore', label: 'Explore' },
              { value: 'compare', label: 'Compare' },
            ]}
          />
        ) : null}
      </div>
    ),
  };

  return (
    <ScreenFrame header={header}>
      {mode === 'compare' ? (
        <CompareGrid databases={databases} groups={groupList} currentDbId={dbId} />
      ) : dbId ? (
        dbs.isLoading ? (
          <Skeleton />
        ) : !db ? (
          <EmptyState
            title="That database is no longer available."
            description="Choose another one to explore."
            actions={<Button onClick={() => openChooser()}>Choose a database</Button>}
          />
        ) : openBlocker(db) && !(openAnyway === db.id && db.chunk_count > 0) ? (
          <EmptyState
            title={
              readiness(db) === 'embedding'
                ? `${db.title} is still embedding.`
                : readiness(db) === 'failed'
                  ? `Embedding ${db.title} failed.`
                  : `${db.title} has nothing embedded yet.`
            }
            description={openBlocker(db)}
            actions={
              <>
                <Button onClick={() => navigate('/databases')}>Open Databases</Button>
                {readiness(db) === 'failed' && db.chunk_count > 0 ? (
                  <Button variant="secondary" onClick={() => setOpenAnyway(db.id)}>
                    Explore what was embedded
                  </Button>
                ) : null}
                <Button variant="ghost" onClick={() => openChooser()}>
                  Choose another database
                </Button>
              </>
            }
          />
        ) : (
          <Explorer
            key={`${dbId}|${groupId ?? ''}`}
            {...props}
            db={db}
            databases={databases}
            groups={groupList}
          />
        )
      ) : null}
    </ScreenFrame>
  );
}

// --------------------------------------------------------------------------------------------------------------

function Explorer({
  db,
  databases,
  groups,
  groupId,
  initialSpec,
  badQuery,
}: WorkspaceProps & { db: Database; databases: Database[]; groups: Group[] }) {
  const dbId = db.id;
  const barRef = useRef<QueryBarHandle>(null);
  const viewRef = useRef<MapViewHandle>(null);
  const topRef = useRef<HTMLDivElement>(null);
  /** A viewer toolbar this narrow keeps one row: Appearance and the arrangement switch show icons only. */
  const topW = useElementSize(topRef).w;
  const compactTop = topW < 680;
  /** The arrangement switch keeps its words ("Similar together", "Broad spread") until the toolbar is too narrow for them. */
  const iconSwitch = topW < SWITCH_SELECTED_W;
  const selectedSwitch = topW < SWITCH_WORDS_W;
  const addCell = useAddCell();
  const remember = useObserveStore((s) => s.remember);
  const recents = useObserveStore((s) => s.recents[dbId]) ?? [];
  // What colours the maps is remembered for each database; a field that no longer exists falls back to rank.
  const colourPref = useObserveStore((s) => sanitiseColourBy(s.colourByDb[dbId] ?? s.colourBy));
  const setColourBy = (c: ColourBy) => useObserveStore.getState().setColourByFor(dbId, c);
  const mapStyle = useMapStyle();
  const theme = useResolvedTheme();
  // Coming back to this database (from another space, or after a restart) puts it back as it was left. A saved group or
  // a query in the link is its own starting point: only the view and camera come back then.
  const [saved] = useState<ExplorerSession | null>(
    () => useObserveStore.getState().explorers[dbId] ?? null,
  );
  const fresh = Boolean(groupId) || Boolean(initialSpec);
  const back = fresh ? null : saved;
  const flt = useObserveFilters(
    dbId,
    back ? { filters: back.filters, must: back.must } : undefined,
  );
  // Filters start closed (the open panel covers the map) and stay as the person left them.
  const [filtersOpen, setFiltersOpenState] = useState(
    () => useObserveStore.getState().filtersOpen ?? false,
  );
  const setFiltersOpen = (open: boolean) => {
    setFiltersOpenState(open);
    useObserveStore.getState().setFiltersOpen(open);
  };
  const [fltHost, setFltHost] = useState<HTMLElement | null>(null);
  const fieldKey = fieldOfColour(colourPref);
  const scheme = useMemo(
    () => (fieldKey ? buildScheme(flt.facets, fieldKey, theme, mapStyle.categories) : null),
    [fieldKey, flt.facets, theme, mapStyle.categories],
  );
  const colourBy: ColourBy = fieldKey && !scheme ? 'rank' : colourPref;
  // ---- saved labels (3B): the label on the map colours and filters it; the choice is kept with the explorer
  const labelsQ = useLabels(dbId);
  const [activeLabel, setActiveLabelState] = useState<ActiveLabel | null>(back?.label ?? null);
  const labelList = useMemo<SavedLabel[]>(() => labelsQ.data ?? [], [labelsQ.data]);
  // A label that was deleted (or never existed here) lets go of the map once the list has loaded.
  const liveLabel =
    labelsQ.isSuccess && activeLabel && !labelList.some((l) => l.id === activeLabel.id)
      ? null
      : activeLabel;
  const labelScoresQ = useLabelScores(liveLabel?.id);
  const labelScores = labelScoresQ.data;
  const [labelDialog, setLabelDialog] = useState<{
    mode: LabelDialogMode;
    label?: SavedLabel | null;
  } | null>(null);
  const setActiveLabel = (next: ActiveLabel | null) => setActiveLabelState(next);

  const [viewState, setViewState] = useState<ObserveView>(saved?.view ?? '3d');
  /** The view the person was on before the axis strip, which an axis query that ends goes back to. */
  const lastView = useRef<ObserveView>(saved?.view && saved.view !== 'axis' ? saved.view : '3d');
  const [showRegions, setShowRegions] = useState(saved?.showRegions ?? false);
  const [showEdges, setShowEdges] = useState(saved?.showEdges ?? true);
  // Group by theme: the arrangement and the regions are worked out with each book's own flavour set aside. It needs two
  // sources; with one the default arrangement is used whatever was remembered.
  const [groupingChoice, setGroupingChoice] = useState<MapGrouping>(saved?.grouping ?? 'source');
  const grouping: MapGrouping =
    groupingChoice === 'theme' && db.member_count >= 2 ? 'theme' : 'source';
  /** The 3D camera as it was last left; a ref, since the map reports it often and nothing here draws from it. */
  const camera = useRef<SavedCamera | null>(saved?.camera ?? null);
  const [autoRotateOn, setAutoRotate] = useState(false);
  // Spinning is motion: with Reduce motion on, the control is disabled and says why.
  const reducedMotion = prefersReducedMotion();
  const autoRotate = autoRotateOn && !reducedMotion;
  const [showAll, setShowAll] = useState(false);
  const [spec, setSpec] = useState<QuerySpec | null>(initialSpec ?? back?.spec ?? null);
  const [topN, setTopN] = useState(back?.topN ?? 10);
  /** True while the count is the one a region click chose (up to 100), not one the person picked. */
  const regionCount = useRef(false);
  const [perSource, setPerSource] = useState(back?.perSource ?? false);
  const [diversify, setDiversify] = useState(back?.diversify ?? false);
  const [selectedId, setSelectedId] = useState(back?.selectedId ?? '');
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [leftGroup, setLeftGroup] = useState(false);
  // Theme words: the second panel of the right column, opt-in. Remembered with the rest of the explorer.
  const [themeSession, setThemeSession] = useState<ThemeSession>(
    saved?.themes ?? DEFAULT_THEME_SESSION,
  );
  const updateThemes = useCallback(
    (patch: Partial<ThemeSession>) => setThemeSession((cur) => ({ ...cur, ...patch })),
    [],
  );
  const sac = useSaveAndCompose();
  /** Set by Find related: the passage the current query came from, for the group's default name. */
  const [related, setRelated] = useState<{ title: string; rank: number } | null>(null);

  const groupQ = useGroup(groupId);
  const groupMode = Boolean(groupId) && !leftGroup;
  const group = groupMode ? groupQ.data : undefined;

  // The axis strip is offered only while an A to B axis query is on (a saved group has no scores for every passage).
  const axisOn = !groupMode && spec?.kind === 'axis' && validate(spec) === '';
  const viewMode: ObserveView = viewState === 'axis' && !axisOn ? lastView.current : viewState;
  const setViewMode = (v: ObserveView) => {
    if (v !== 'axis') lastView.current = v;
    setViewState(v);
  };
  useEffect(() => {
    if (viewState === 'axis' && !axisOn) setViewState(lastView.current);
  }, [viewState, axisOn]);

  // Opening a saved group fills the bar with its query and locks it.
  useEffect(() => {
    if (group) {
      barRef.current?.load(group.query);
      setSpec(group.query);
      setTopN(group.top_n);
      setPerSource(group.per_source);
      setDiversify(false); // a group's ranks are frozen: it stores no ordering option
    }
  }, [group]);
  useEffect(() => {
    if (initialSpec && !groupId) barRef.current?.load(initialSpec);
  }, [initialSpec, groupId]);
  // A restored query goes back into the bar (and its search type) as well.
  useEffect(() => {
    if (back?.spec && !initialSpec) barRef.current?.load(back.spec);
  }, []);

  // The count is applied 300 ms after it stops changing, so stepping it does not run a query per click. Restoring a
  // query from the history sets both at once: its results come from the cache without waiting.
  const [debouncedN, setDebouncedN] = useState(topN);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedN(topN), 300);
    return () => clearTimeout(t);
  }, [topN]);
  const setCurrent = useObserveStore((s) => s.setCurrent);
  const input =
    spec && !groupMode && flt.ready && validate(spec) === ''
      ? {
          query: withGrouping(spec, grouping),
          top_n: debouncedN,
          per_source: perSource,
          include_all_scores: true,
          ...(diversify ? { diversify: true } : {}),
          ...(flt.only ? { only_sources: flt.only } : {}),
          ...(flt.must ? { must_contain: flt.must } : {}),
        }
      : null;
  const dbVersion = `${db.chunk_count}|${db.member_count}|${db.model}|${db.model_digest}|${db.out_of_date}|${optionsSummary(buildOptions(db))}`;
  const run = useObserveQuery(dbId, input, dbVersion);
  // With no query the hook still hands back the last results as placeholder data: they are not shown.
  const live = run.data && !groupMode && spec ? run.data : undefined;
  const busy = run.isFetching && Boolean(input);
  // The results on screen belong to an earlier query (or N) while a new one loads or waits out the debounce: they must
  // not be saved, pinned or copied under the new query's name.
  const stale =
    !groupMode && Boolean(spec) && (busy || run.isPlaceholderData || topN !== debouncedN);

  const queryCell = (): CellConfig => ({
    kind: 'query',
    db_id: dbId,
    spec: withGrouping(spec!, grouping),
    top_n: topN,
    per_source: perSource,
    ...(diversify ? { diversify: true } : {}),
    ...(flt.only ? { only_sources: flt.only } : {}),
    ...(flt.must ? { must_contain: flt.must } : {}),
  });

  // Compare offers what is on screen here as "Current results".
  useEffect(() => {
    if (groupMode && group)
      setCurrent({ cfg: { kind: 'group', group_id: group.id }, label: group.name });
    else if (spec && validate(spec) === '')
      setCurrent({
        cfg: queryCell(),
        label: shortQuery(displayQuery(spec, titles)),
      });
  }, [groupMode, group, spec, dbId, topN, perSource, diversify, flt.only, flt.must]);

  const hits: readonly Hit[] = useMemo(() => {
    if (groupMode) return (group?.members ?? []).filter((m) => !m.excluded);
    return live?.results ?? [];
  }, [groupMode, group, live]);
  const byId = useMemo(() => new Map(hits.map((h) => [h.chunk_id, h])), [hits]);

  useEffect(() => {
    // A region, or bridges between two chosen regions, name ids that change with the layout: not remembered.
    const unstable = spec?.kind === 'region' || (spec?.kind === 'bridge' && Boolean(spec.between));
    if (live && spec && !unstable && !run.isPlaceholderData) remember(dbId, spec);
  }, [live?.query_id]);

  // ---- the map and titles
  const layoutChoice = useLayoutChoice(dbId);
  const mapQ = useMap(dbId, layoutChoice.request, grouping);
  const edgesQ = useMapEdges(dbId, viewMode === '3d', grouping);
  const map = useMemo(
    () =>
      mapQ.data ? normaliseMap({ ...mapQ.data, edges: edgesQ.data ?? mapQ.data.edges }) : null,
    [mapQ.data, edgesQ.data],
  );
  const regionsQ = useRegions(dbId, true, grouping);
  const regionView = useMemo(() => {
    const v = prepareRegions(regionsQ.data);
    return v && map && v.n === map.ids.length ? v : null;
  }, [regionsQ.data, map]);
  // A region colouring that is not available (still computing) shows the rank colours instead.
  // A label colouring needs the label and its scores; without them the rank colours show instead.
  const colourShown: ColourBy =
    colourBy === 'region' && !regionView
      ? 'rank'
      : colourBy === 'label' && !(liveLabel && labelScores)
        ? 'rank'
        : colourBy;
  const regionSel = chosenRegion(spec, regionView);
  const regionNameOf = useCallback(
    (id: number) => {
      const r = regionView?.byId.get(id);
      return r ? regionName(r) : `region ${id}`;
    },
    [regionView],
  );
  const sources = useSources();
  const titles = useMemo(() => {
    const t: Record<string, string> = {};
    for (const s of sources.data ?? []) t[s.id] = s.title;
    for (const s of live?.sources ?? []) t[s.source_id] = s.source_title;
    for (const h of hits) t[h.source_id] = h.source_title;
    return t;
  }, [sources.data, live, hits]);
  const { lanes, hidden: hiddenLanes } = useMemo(
    () =>
      map ? visibleLanes(map, hits, live?.sources, titles, showAll) : { lanes: [], hidden: 0 },
    [map, hits, live, titles, showAll],
  );

  // Every finished query goes into the history (and Back / Forward learn which one is showing).
  useEffect(() => {
    if (
      !live ||
      !spec ||
      spec.kind === 'region' ||
      (spec.kind === 'bridge' && spec.between) ||
      groupMode ||
      run.isPlaceholderData
    )
      return;
    const snap = snapshotOf(spec);
    noteRun(snap, live.results.length, friendlyQuery(live.display ?? display(spec, titles)));
    histVisit(dbId, snap);
  }, [live?.query_id]);

  // ---- what is remembered for the next visit (the explorer's state, kept in Observe's own store)
  useEffect(() => {
    const patch: Partial<ExplorerSession> = {
      view: viewMode,
      showRegions,
      showEdges,
      grouping: groupingChoice,
      label: liveLabel,
      themes: themeSession,
    };
    if (!groupMode) {
      const keep = storableSpec(spec);
      Object.assign(patch, {
        spec: keep,
        topN: keep ? topN : 10,
        perSource,
        diversify,
        filters: flt.snapshot().filters,
        must: flt.must,
        selectedId,
      });
    }
    useObserveStore.getState().saveExplorer(dbId, patch);
  }, [
    dbId,
    viewMode,
    showRegions,
    showEdges,
    groupingChoice,
    themeSession,
    groupMode,
    spec,
    topN,
    perSource,
    diversify,
    flt.filters,
    flt.must,
    selectedId,
    liveLabel,
  ]);
  /**
   * Switching the arrangement: the regions of the other one have other ids, so a region (or "between two regions")
   * query on screen goes, with its selection; every other query stays and runs as before.
   */
  const changeGrouping = (next: MapGrouping) => {
    if (next === groupingChoice) return;
    setGroupingChoice(next);
    if (spec?.kind === 'region' || (spec?.kind === 'bridge' && spec.between)) {
      regionCount.current = false;
      setSpec(null);
      setSelectedId('');
      setExcluded(new Set());
    }
  };
  // A remembered selection that is no longer on the map (the database was embedded again) is let go of.
  const selectionChecked = useRef(false);
  useEffect(() => {
    if (!map || selectionChecked.current) return;
    selectionChecked.current = true;
    if (selectedId && indexOfChunk(map, selectedId) < 0) setSelectedId('');
  }, [map]);
  const onCameraChange = useCallback(
    (c: SavedCamera) => {
      camera.current = c;
      useObserveStore.getState().saveExplorer(dbId, { camera: c });
    },
    [dbId],
  );

  // ---- selection
  const previewChunk = useChunk(selectedId && !byId.has(selectedId) ? selectedId : undefined);
  const preview: CardHit | null = useMemo(() => {
    const c = previewChunk.data;
    if (!c || !selectedId || byId.has(selectedId)) return null;
    return {
      chunk_id: c.id,
      source_title: c.source_snapshot?.title ?? titles[c.source_id] ?? '',
      text: c.text,
      page_start: c.page_start,
      page_end: c.page_end,
      seq: c.seq,
    };
  }, [previewChunk.data, selectedId, byId, titles]);

  // A card and a map point select the same way: click selects, click again clears.
  const select = useCallback((id: string) => setSelectedId((cur) => (cur === id ? '' : id)), []);
  const step = useCallback(
    (dir: number) => {
      if (hits.length === 0) return;
      const i = hits.findIndex((h) => h.chunk_id === selectedId);
      const next =
        i < 0
          ? dir > 0
            ? hits[0]
            : hits[hits.length - 1]
          : hits[Math.min(Math.max(i + dir, 0), hits.length - 1)];
      if (next) setSelectedId(next.chunk_id);
    },
    [hits, selectedId],
  );

  const axisEnds = useMemo(
    () => (spec?.kind === 'axis' ? { negative: spec.negative, positive: spec.positive } : null),
    [spec],
  );
  const poles = useMemo(() => polesOf(spec), [spec]);
  // Words along the axis strip: the library's words placed by closeness to each end (needs the prepared word list).
  const axisWordsOn = themeSession.axisWords && viewMode === 'axis' && poles !== null;
  const vocabQ = useThemeVocabulary(dbId, axisWordsOn || themeSession.panel === 'themes');
  const buildVocab = useBuildVocabulary(dbId);
  const vocabReady = vocabQ.data?.status === 'ready';
  const axisWordsQ = useAxisWords(
    dbId,
    axisWordsOn && vocabReady && poles
      ? {
          negative: poles.negative,
          positive: poles.positive,
          ...(themeSession.scope ? { source_id: themeSession.scope } : {}),
          include_once: themeSession.includeOnce,
          hide_names: themeSession.hideNames,
        }
      : null,
    `${vocabQ.data?.status ?? '?'}|${vocabQ.data?.words ?? 0}`,
  );
  const info = useCallback(
    (id: string): HoverInfo | null => {
      const h = byId.get(id);
      if (h) {
        return {
          title: `#${h.rank} · ${h.source_title}`,
          meta: `${axisEnds ? scoreLabel(h, axisEnds) : `Score ${scoreText(h)}`} · ${locationText(h)}`,
          body: firstWords(h.text, 22),
        };
      }
      if (map) {
        const i = indexOfChunk(map, id);
        if (i >= 0)
          return {
            title: titles[map.sources[map.sourceIdx[i]!]!] ?? 'Passage',
            meta: `Passage ${map.seq[i]! + 1} \u00b7 not in the results`,
            body: 'Click to preview it.',
          };
      }
      return { title: 'Passage' };
    },
    [byId, map, titles, axisEnds],
  );

  const sourceOptions = useMemo(
    () => (map?.sources ?? []).map((id) => ({ id, title: titles[id] ?? id })),
    [map, titles],
  );
  const mineGroups = groups.filter((g) => g.db_id === dbId);
  const addExampleToTray = useObserveStore((s) => s.addExample);
  // The passages ticked for "Like these, not those" are what a label made "from the examples" would learn from.
  const trayState = useObserveStore((s) => s.examples);
  const trayIds = useMemo(
    () =>
      trayState.dbId === dbId
        ? { like: trayState.like.map((x) => x.id), unlike: trayState.unlike.map((x) => x.id) }
        : { like: [], unlike: [] },
    [trayState, dbId],
  );
  const trayLike = trayIds.like.length;
  const trayUnlike = trayIds.unlike.length;
  const addExample = (id: string, side: 'like' | 'unlike') => {
    const h = byId.get(id);
    const text = h?.text ?? previewChunk.data?.text ?? '';
    const why = addExampleToTray(dbId, side, {
      id,
      text,
      source_title: h?.source_title ?? preview?.source_title ?? '',
    });
    if (why) return toast({ title: why, tone: 'warning' });
    if (groupMode)
      return toast({
        title: 'Added to your examples. Re-run the group as a new query to search with them.',
        tone: 'success',
      });
    barRef.current?.showExamples();
  };

  // ---- actions
  const histVisit = useHistoryStore((s) => s.visit);
  const histRecord = useHistoryStore((s) => s.record);
  const nav = useHistoryStore((s) => s.nav[dbId]);
  const canBack = Boolean(nav && nav.at > 0);
  const canForward = Boolean(nav && nav.at < nav.stack.length - 1);
  const [historyOpen, setHistoryOpen] = useState(false);
  const setTrayExamples = useObserveStore((s) => s.setExamples);

  /** What it takes to put the query on screen back as it is now: its fields, options and the Like these tray. */
  /** The filters a remembered query keeps (only what is on: an unfiltered query stores nothing extra). */
  const filterPart = (must = flt.must): Pick<Restorable, 'filters' | 'must'> => {
    const f = flt.snapshot().filters;
    return { ...(isActive(f) ? { filters: f } : {}), ...(must ? { must } : {}) };
  };
  const snapshotOf = (s: QuerySpec, mustOverride?: MustContain | null): Restorable => {
    const base: Restorable = { spec: s, topN, perSource, diversify, ...filterPart(mustOverride) };
    if (s.kind !== 'examples') return base;
    const tray = useObserveStore.getState().examples;
    const all = tray.dbId === dbId ? [...tray.like, ...tray.unlike] : [];
    const pick = (ids: readonly string[]): HistoryExample[] =>
      ids.map((id) => {
        const p: ExamplePassage = all.find((x) => x.id === id) ?? {
          id,
          text: '',
          source_title: '',
        };
        return { id, text: p.text.slice(0, 400), source_title: p.source_title };
      });
    return { ...base, like: pick(s.like), unlike: pick(s.unlike ?? []) };
  };
  const newId = () => `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  /** Notes a run in the history list (a repeat of the same query moves it to the top, it is not added twice). */
  const noteRun = (snap: Restorable, count: number, display: string) =>
    histRecord(dbId, {
      ...snap,
      id: newId(),
      key: historyKey(snap.spec, snap.perSource, snap.diversify, snap.filters, snap.must),
      display,
      dbId,
      dbTitle: db.title,
      count,
      at: Date.now(),
      pinned: false,
    });

  const submit = (s: QuerySpec) => {
    setRelated(null);
    // Words picked from Distinctive words belong to the selection they were picked in. Moving on to another query
    // lets go of them (searching for the same query again keeps them); words the person typed stay.
    const sameQuery = spec !== null && JSON.stringify(spec) === JSON.stringify(s);
    const dropPicks =
      picks.length > 0 &&
      !sameQuery &&
      flt.draft.text.trim() === (mustFromPicks(picks)?.text ?? '');
    setSpec(s);
    setSelectedId('');
    setExcluded(new Set());
    if (dropPicks) setPicked([]);
    // The 100 a region click asked for does not follow the person to an unrelated query.
    if (regionCount.current && s.kind !== 'region') {
      regionCount.current = false;
      setTopN(10);
      setDebouncedN(10);
    }
    // Search also applies what is typed in Must contain.
    const must = dropPicks ? (flt.applyMust(null), null) : flt.commitDraft();
    const snap = snapshotOf(s, must);
    histVisit(dbId, snap);
    // Searching again for what is already showing runs nothing new, but it is still the latest thing you asked.
    if (
      live &&
      spec &&
      historyKey(s, perSource, diversify, snap.filters, snap.must) ===
        historyKey(spec, perSource, diversify, filterPart().filters, filterPart().must)
    )
      noteRun(snap, live.results.length, friendlyQuery(live.display ?? display(s, titles)));
  };
  /**
   * The query was emptied: its results leave the map (rings), the list and the cards. A selected passage that was one of
   * those results goes with them; one the person picked elsewhere on the map (not a result) stays selected.
   */
  const clearQuery = () => {
    if (groupMode) return;
    setRelated(null);
    regionCount.current = false;
    if (spec) setSpec(null);
    if (selectedId && byId.has(selectedId)) setSelectedId('');
    setExcluded(new Set());
  };
  /**
   * Enter in Must contain: search for what is in the query box (with the field applied), as Search does. When the box
   * holds no complete query, the field is applied to the query that is showing; with none showing, the box is focused.
   */
  const applyMust = () => {
    // A region on screen is not what the box says (clicking one does not fill it): keep the region.
    if (!groupMode && spec?.kind !== 'region' && barRef.current?.peek()) {
      const s = barRef.current.build();
      if (s) return submit(s);
    }
    flt.commitDraft();
    if (!spec) barRef.current?.focus();
  };

  /**
   * Clicking a region (its name or its outline in the Overview) selects its passages: the engine ranks them most
   * central first, up to the 100 a group can hold. Saving and Compose then work as for any results.
   */
  const selectRegion = (r: RegionItem) => {
    if (groupMode) {
      setLeftGroup(true);
      sac.forget();
    }
    setRelated(null);
    if (picks.length > 0) {
      flt.applyMust(null); // picked words belong to the selection they came from
      setPicked([]);
    }
    const count = Math.min(r.size, 100);
    regionCount.current = true;
    setSpec(regionSpec(r));
    setTopN(count);
    setDebouncedN(count);
    setPerSource(false);
    setDiversify(false);
    setSelectedId('');
    setExcluded(new Set());
  };

  /** Clicking a word: the same selection, narrowed to the passages that carry the picked words. */
  const pickWord = (word: string) => {
    const next = togglePick(picks, word);
    if (groupMode && group) leaveGroup(group.query);
    flt.applyMust(mustFromPicks(next));
    setPicked(next);
    if (!spec && next.length > 0) {
      // Filters with no query yet: rank the passages that carry the words by closeness to the words themselves.
      const s: QuerySpec = { kind: 'text', text: next.join(' ') };
      barRef.current?.load(s);
      setSpec(s);
    }
    setSelectedId('');
    setExcluded(new Set());
  };
  /** Theme words: search for the theme with the word required, and show the results. */
  const showThemePassages = (word: string, tspec: Partial<ThemeSpec>) => {
    const text = tspec.search?.text ?? (tspec.phrases ?? []).slice(0, 3).join(', ');
    if (!text) return;
    const s: QuerySpec = { kind: 'text', text };
    if (groupMode) {
      setLeftGroup(true);
      sac.forget();
    }
    setRelated(null);
    regionCount.current = false;
    barRef.current?.load(s);
    flt.applyMust({ text: word, mode: 'word' });
    setPicked([]);
    setSpec(s);
    setSelectedId('');
    setExcluded(new Set());
    updateThemes({ panel: 'passages' });
  };
  /** Theme words: open one passage on the map and in the passages panel. */
  const openThemePassage = (id: string) => {
    updateThemes({ panel: 'passages' });
    setSelectedId(id);
    viewRef.current?.focus(id);
  };
  /** A region the filters leave out: read it without them. */
  const readWithoutFilters = (r: RegionItem) => {
    flt.clearAll();
    setPicked([]);
    selectRegion(r);
  };

  /** Puts a remembered query back: type, fields, options and the Like these tray. The results come from the cache. */
  const restore = (r: Restorable) => {
    if (groupMode) {
      setLeftGroup(true);
      sac.forget();
    }
    barRef.current?.load(r.spec);
    if (r.spec.kind === 'examples') {
      const fill = (ids: readonly string[], kept?: HistoryExample[]): ExamplePassage[] =>
        ids.map((id) => kept?.find((x) => x.id === id) ?? { id, text: '', source_title: '' });
      setTrayExamples(dbId, fill(r.spec.like, r.like), fill(r.spec.unlike ?? [], r.unlike));
    }
    setRelated(null);
    regionCount.current = false;
    setSpec(r.spec);
    setTopN(r.topN);
    setDebouncedN(r.topN);
    setPerSource(r.perSource);
    setDiversify(r.diversify);
    flt.restore(r);
    setSelectedId('');
    setExcluded(new Set());
  };
  const goBack = () => {
    const r = useHistoryStore.getState().back(dbId);
    if (r) restore(r);
  };
  const goForward = () => {
    const r = useHistoryStore.getState().forward(dbId);
    if (r) restore(r);
  };
  const fromHistory = (e: HistoryEntry) => {
    const snap: Restorable = {
      spec: e.spec,
      topN: e.topN,
      perSource: e.perSource,
      diversify: e.diversify,
      like: e.like,
      unlike: e.unlike,
      ...(e.filters ? { filters: e.filters } : {}),
      ...(e.must ? { must: e.must } : {}),
    };
    histVisit(dbId, snap);
    restore(snap);
  };
  // Alt+Left and Alt+Right: Back and Forward. Not while typing, and not with a dialog, menu or list open.
  const keysRef = useRef({ goBack, goForward });
  keysRef.current = { goBack, goForward };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (isTextEntry(e.target)) return;
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
        )
      )
        return;
      e.preventDefault();
      if (e.key === 'ArrowLeft') keysRef.current.goBack();
      else keysRef.current.goForward();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const leaveGroup = (s: QuerySpec | null) => {
    setLeftGroup(true);
    sac.forget();
    barRef.current?.load(s ?? (group?.query as QuerySpec));
    if (s) setSpec(s);
    else if (group) setSpec(group.query);
  };
  const findRelated = (id: string) => {
    const source = byId.get(id);
    const text = (source?.text ?? previewChunk.data?.text ?? '').trim().slice(0, 400);
    if (!text) return;
    const s: QuerySpec = { kind: 'text', text };
    if (groupMode) setLeftGroup(true);
    barRef.current?.load(s);
    submit(s);
    if (source) setRelated({ title: source.source_title, rank: source.rank });
  };
  const locate = (id: string) => viewRef.current?.focus(id);
  const toggleExclude = (id: string) =>
    setExcluded((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const notice = useMemo(() => {
    if (groupMode || hits.length === 0) return '';
    return weakMatchNotice(spec?.kind, Math.max(...hits.map((h) => h.score)));
  }, [groupMode, hits, spec]);

  const currentSig = () =>
    spec
      ? `${signature(dbId, spec, topN, perSource)}|d:${diversify}|x:${[...excluded].sort().join(',')}|o:${(flt.only ?? []).join(',')}|m:${flt.must ? `${flt.must.mode}:${flt.must.text}` : ''}`
      : '';
  const saveContext = (extra: Partial<SaveContext> = {}): SaveContext => ({
    dbId,
    spec: withGrouping(spec!, grouping),
    topN,
    perSource,
    diversify,
    ...(flt.only ? { onlySources: flt.only } : {}),
    mustContain: flt.must,
    hits,
    excluded,
    defaultName: friendlyQuery(defaultGroupName(spec!, related, titles)),
    titles,
    ...extra,
  });
  const canSave = hits.length > 0 && !groupMode && Boolean(spec) && !stale;

  const openCompose = () => {
    if (group) return sac.composeGroup(group.id);
    if (!canSave) return;
    sac.compose(saveContext(), { sig: currentSig() });
  };
  const pin = async () => {
    if (!hits.length || stale) return;
    const cfg: CellConfig = group ? { kind: 'group', group_id: group.id } : queryCell();
    const r = await addCell(cfg);
    const n = useObserveStore.getState().cells.length;
    if (r.ok) toast({ title: `Pinned to Compare (${n} of 9)`, tone: 'success' });
    else toast({ title: r.error, tone: 'danger' });
  };
  const copy = async (kind: string) => {
    if (!hits.length || stale) return;
    const modelName = live?.model ?? db.model;
    let out: string;
    if (kind === 'text') out = hits.map((h) => h.text).join('\n\n');
    else if (kind === 'cited')
      out = hits
        .map((h) => {
          const pg = pageText(h);
          return `${h.text}\n\u2014 ${h.source_title}${pg ? `, ${pg}` : ''} (score ${scoreText(h)})`;
        })
        .join('\n\n');
    else if (kind === 'json')
      out = JSON.stringify(
        {
          query: spec,
          display: spec ? display(spec, titles) : '',
          database: db.title,
          model: modelName,
          top_n: topN,
          per_source: perSource,
          diversify,
          results: hits,
        },
        null,
        2,
      );
    else
      out = `Query: ${friendlyQuery(live?.display ?? (spec ? display(spec, titles) : ''))}\nDatabase: ${db.title}\nModel: ${modelName}\nPassages: ${hits.length}${perSource ? ' (per source)' : ''}${diversify ? ', spread out' : ''}`;
    try {
      await navigator.clipboard.writeText(out);
      toast({ title: 'Copied.', tone: 'success' });
    } catch {
      toast({ title: 'Copying is not available here.', tone: 'warning' });
    }
  };
  const copyActions: MenuAction[] = [
    { id: 'text', label: 'Copy passages' },
    { id: 'cited', label: 'Copy with sources' },
    { id: 'json', label: 'Copy as JSON' },
    { id: 'query', label: 'Copy query details' },
  ];

  // ---- choices for the database picker
  const choices = useMemo(
    () => [
      ...databases.map((d) => ({ value: `db:${d.id}`, label: d.title })),
      ...groups.map((g) => ({ value: `grp:${g.id}`, label: `Group \u00b7 ${g.name}` })),
    ],
    [databases, groups],
  );
  const choose = (c: string) => {
    if (c.startsWith('db:')) navigate(`/observe/${c.slice(3)}`);
    else if (c.startsWith('grp:')) {
      const g = groups.find((x) => x.id === c.slice(4));
      if (g) navigate(`/observe/${g.db_id}?group=${g.id}`);
    }
  };

  const recordRecent = useRecordRecent();
  useEffect(() => {
    recordRecent.mutate(
      { kind: groupId ? 'group' : 'db', id: groupId ?? dbId },
      { onError: () => undefined },
    );
  }, [dbId, groupId]);
  useCommands([
    {
      id: 'observe.focus-query',
      title: 'Observe: focus the query',
      section: 'Observe',
      icon: 'search',
      shortcut: '/',
      run: () => barRef.current?.focus(),
    },
    {
      id: 'observe.history-back',
      title: 'Observe: back to the previous query',
      subtitle: 'Alt+Left',
      section: 'Observe',
      icon: 'arrow-left',
      disabledReason: canBack ? undefined : 'There is no earlier query',
      run: goBack,
    },
    {
      id: 'observe.history-forward',
      title: 'Observe: forward to the next query',
      subtitle: 'Alt+Right',
      section: 'Observe',
      icon: 'arrow-right',
      disabledReason: canForward ? undefined : 'There is no later query',
      run: goForward,
    },
    {
      id: 'observe.history',
      title: 'Observe: browse your queries',
      section: 'Observe',
      icon: 'clock',
      run: () => setHistoryOpen(true),
    },
    {
      id: 'observe.view-3d',
      title: 'Observe: show the 3D map',
      section: 'Observe',
      run: () => setViewMode('3d'),
    },
    {
      id: 'observe.view-2d',
      title: 'Observe: show the Positions view',
      section: 'Observe',
      run: () => setViewMode('2d'),
    },
    ...(axisOn
      ? [
          {
            id: 'observe.view-axis',
            title: 'Observe: show the axis strip',
            section: 'Observe',
            run: () => setViewMode('axis'),
          },
        ]
      : []),
    {
      id: 'observe.view-overview',
      title: 'Observe: show the Overview (regions)',
      section: 'Observe',
      run: () => setViewMode('overview'),
    },
    {
      id: 'observe.toggle-regions',
      title: 'Observe: show or hide region names on the 3D map',
      section: 'Observe',
      run: () => {
        setViewMode('3d');
        setShowRegions((v) => !v);
      },
    },
    {
      id: 'observe.reset-view',
      title: 'Observe: reset the view',
      section: 'Observe',
      icon: 'focus',
      run: () => viewRef.current?.reset(),
    },
    {
      id: 'observe.save-group',
      title: 'Observe: save the results as a paragraph group',
      section: 'Observe',
      icon: 'save',
      disabledReason: canSave ? undefined : stale ? WAIT_REASON : 'Run a query first',
      run: () => sac.save(saveContext(), { sig: currentSig() }),
    },
    {
      id: 'observe.toggle-filters',
      title: 'Observe: show or hide the filters',
      section: 'Observe',
      icon: 'filter',
      run: () => setFiltersOpen(!filtersOpen),
    },
    {
      id: 'observe.clear-filters',
      title: 'Observe: clear every filter',
      section: 'Observe',
      disabledReason: flt.chips.length > 0 ? undefined : 'No filter is on',
      run: flt.clearAll,
    },
    {
      id: 'observe.compare',
      title: 'Observe: compare queries side by side',
      section: 'Observe',
      icon: 'swap',
      run: () => navigate(`/observe/${dbId}?mode=compare`),
    },
  ]);

  // A label's bands take the first colour of the chosen map palette, from the quiet grey up to the full colour.
  const labelColours = useMemo(
    () => bandColours(mapStyle.categories[0]!, neutralColours(theme).other),
    [mapStyle.categories, theme],
  );
  const labelLegend = useMemo(
    () =>
      colourShown === 'label' && liveLabel && labelScores
        ? {
            name: labelList.find((l) => l.id === liveLabel.id)?.name ?? 'label',
            colours: labelColours,
            counts: bandCounts(labelScores.percentile),
            missing: neutralColours(theme).missing,
            notScored: labelScores.passage_count - labelScores.scored_count,
            threshold: liveLabel.threshold,
          }
        : null,
    [colourShown, liveLabel, labelScores, labelList, labelColours, theme],
  );
  // The one colour model: a field colours by source, a region by the region a passage sits in. Rank and source are
  // drawn by the views themselves.
  const pointColours = useMemo<PointColours | null>(() => {
    if (!map) return null;
    if (scheme) return pointColoursOf(scheme, map);
    if (colourShown === 'region' && regionView && regionView.n === map.ids.length)
      return regionPointColours(regionView, neutralColours(theme).other, mapStyle.categories);
    if (colourShown === 'label' && labelScores && labelScores.percentile.length === map.ids.length)
      return labelPointColours(labelScores.percentile, labelColours, neutralColours(theme).missing);
    return null;
  }, [scheme, map, colourShown, regionView, theme, mapStyle.categories, labelScores, labelColours]);
  // The source filters and the label's score threshold both dim what they leave out.
  const dim = useMemo(() => {
    if (!map) return null;
    const byScore =
      labelScores && labelScores.percentile.length === map.ids.length
        ? thresholdDim(labelScores.percentile, liveLabel?.threshold ?? 0)
        : null;
    return mergeDim(dimmedPoints(map, flt.matching), byScore);
  }, [map, flt.matching, labelScores, liveLabel?.threshold]);

  // ---- distinctive words for the selection (an open group, a region, the filters or the results of a search), and what
  // the filters leave out
  const [picked, setPicked] = useState<string[]>([]);
  /** The words picked from the list, as far as the applied Must contain still says so. */
  const picks = useMemo(() => activePicks(picked, flt.must), [picked, flt.must]);
  /** The passages a search put on screen, as one key: the words are asked again only when the results change. */
  const resultKey =
    !groupMode && spec && picks.length === 0 ? hits.map((h) => h.chunk_id).join(' ') : '';
  const wordsSel = useMemo(
    () => ({
      groupId: groupMode || picks.length > 0 ? groupId : undefined,
      spec,
      region: regionSel,
      grouping,
      only: flt.only,
      // The picked words refine the selection: the list is still about the selection without them.
      must: picks.length > 0 ? null : flt.must,
      resultIds: resultKey ? resultKey.split(' ') : undefined,
    }),
    [groupMode, groupId, picks, spec, regionSel, grouping, flt.only, flt.must, resultKey],
  );
  const kwInput = useMemo(
    () => (flt.ready ? keywordSelection(wordsSel) : null),
    [flt.ready, wordsSel],
  );
  const kwQ = useKeywords(dbId, kwInput);
  const presence = useMemo(
    () => (regionView && dim ? regionPresence(regionView, dim) : []),
    [regionView, dim],
  );
  const presenceById = useMemo(() => new Map(presence.map((p) => [p.id, p])), [presence]);
  const missing = useMemo(() => missingRegions(presence), [presence]);
  const [themeId, setThemeId] = useState(-1);
  const themeRegion = regionView?.byId.get(themeId) ?? null;
  /**
   * What is selected on the map, as one source per passage: the Filters charts show its share. A selected region
   * counts its passages; otherwise the selected passage counts alone.
   */
  const selection = useMemo(() => {
    if (regionSel && regionView && map && regionView.n === map.ids.length) {
      const sourceIds = membersOf(regionView, regionSel).map(
        (i) => map.sources[map.sourceIdx[i]!]!,
      );
      return { label: `the region ${regionName(regionSel)}`, sourceIds };
    }
    const i = selectedId && map ? indexOfChunk(map, selectedId) : -1;
    return i >= 0
      ? { label: 'the selected passage', sourceIds: [map!.sources[map!.sourceIdx[i]!]!] }
      : null;
  }, [selectedId, map, regionSel, regionView]);
  /** The one Colour menu: rank, source, the regions (when the layout has them) and each source field. */
  const colourOptions = useMemo(() => {
    const built = [
      { value: 'rank' as ColourBy, label: 'Colour: rank' },
      { value: 'source' as ColourBy, label: 'Colour: source' },
      ...(regionView ? [{ value: 'region' as ColourBy, label: 'Colour: map region' }] : []),
      ...(liveLabel ? [{ value: 'label' as ColourBy, label: 'Colour: label score' }] : []),
    ];
    const out = [...built];
    const add = (value: ColourBy, label: string) =>
      out.push({
        value,
        label: detailColourLabel(
          label,
          out.map((o) => o.label),
        ),
      });
    for (const f of (flt.facets?.fields ?? []).filter(colourable)) add(fieldColour(f.key), f.label);
    // A year field is binned into decades; where it has a few single years, each one can be told apart as well.
    for (const f of eachYearFields(flt.facets))
      add(fieldColour(f.key + EACH_YEAR), `each ${f.label}`);
    return out;
  }, [flt.facets, regionView, liveLabel]);

  const noQuery = !spec && !groupMode;
  const ran = Boolean(live) || Boolean(group);
  const noReason = hits.length === 0 ? 'Run a query first' : stale ? WAIT_REASON : undefined;

  /** The right column shows passages or, when asked, the Theme words panel. */
  const panelSwitch = (
    <Segmented<ThemeSession['panel']>
      label="Right panel"
      size="sm"
      value={themeSession.panel}
      onValueChange={(v) => updateThemes({ panel: v })}
      options={[
        { value: 'passages', label: 'Passages' },
        {
          value: 'themes',
          label: 'Theme words',
          title: 'Find the words of this database that carry a theme',
        },
      ]}
    />
  );
  const axisScope = themeSession.scope
    ? (sourceOptions.find((x) => x.id === themeSession.scope)?.title ?? '')
    : '';
  const axisWordsProp = axisWordsOn
    ? {
        data: vocabReady ? (axisWordsQ.data ?? null) : null,
        onPick: pickWord,
        note: !vocabReady ? (
          vocabQ.data?.status === 'building' ? (
            <span role="status" data-testid="axis-words-building">
              Preparing the word list{'…'}
            </span>
          ) : (
            <>
              <span>The words along the line need the word list.</span>
              <Button
                size="sm"
                variant="secondary"
                icon="sparkles"
                loading={buildVocab.isPending}
                onClick={() => buildVocab.mutate()}
                data-testid="axis-words-build"
              >
                Prepare the word list
              </Button>
            </>
          )
        ) : axisWordsQ.isError ? (
          <>
            <span role="alert">{axisWordsQ.error.message}</span>
            <Button size="sm" variant="ghost" onClick={() => void axisWordsQ.refetch()}>
              Try again
            </Button>
          </>
        ) : !axisWordsQ.data ? (
          <span role="status">Placing the words{'…'}</span>
        ) : axisScope ? (
          <span data-testid="axis-words-scope">Words from {axisScope}</span>
        ) : null,
      }
    : null;

  const intro = (
    <div className="sp-obs-intro" data-testid="intro">
      <h2 className="t-title">{db.title}</h2>
      <p className="t-meta">
        {db.model} {'\u00b7'} {chunkingLabel(db)} {'\u00b7'} {plural(db.chunk_count, 'passage')}{' '}
        from {plural(db.source_titles.length, 'source')}
        {optionLabels(buildOptions(db)).length > 0 ? (
          <span data-testid="intro-options">
            {' · '}
            {optionLabels(buildOptions(db)).join(' · ')}
          </span>
        ) : null}
      </p>
      {db.source_titles.length > 0 ? (
        <p className="t-meta">
          {db.source_titles.slice(0, 5).join(', ')}
          {db.source_titles.length > 5 ? ' \u2026' : ''}
        </p>
      ) : null}
      <p>
        Search by meaning: a word, a phrase, sea + storm {'\u2212'} calm, or an axis from calm to
        violent. The map shows every passage; your results light up.
      </p>
      {recents.length > 0 ? (
        <>
          <h3 className="t-label">Recent queries</h3>
          <div className="sp-obs-chips">
            {recents.map((r) => (
              <Button
                key={JSON.stringify(r)}
                size="sm"
                variant="secondary"
                onClick={() => {
                  barRef.current?.load(r);
                  submit(r);
                }}
              >
                {displayQuery(r, titles)}
              </Button>
            ))}
          </div>
        </>
      ) : null}
      {mineGroups.length > 0 ? (
        <>
          <h3 className="t-label">Saved groups from this database</h3>
          <div className="sp-obs-chips">
            {mineGroups.slice(0, 4).map((g) => (
              <Button
                key={g.id}
                size="sm"
                variant="ghost"
                title={friendlyQuery(g.query_text)}
                onClick={() => navigate(`/observe/${dbId}?group=${g.id}`)}
              >
                {g.name}
              </Button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );

  /** In the 3D map the view controls float over the bottom of the map, so the map keeps its height. */
  const overlayTools = viewMode === '3d';
  const viewTools = (
    <div className="sp-obs-view__tools" role="toolbar" aria-label="View controls">
      <IconButton
        icon="minus"
        label="Zoom out"
        size="md"
        disabled={!map}
        onClick={() => viewRef.current?.zoomBy(1 / 1.2)}
      />
      <IconButton
        icon="plus"
        label="Zoom in"
        size="md"
        disabled={!map}
        onClick={() => viewRef.current?.zoomBy(1.2)}
      />
      <IconButton
        icon="focus"
        label="Reset view"
        shortcut="R"
        size="md"
        disabled={!map}
        onClick={() => viewRef.current?.reset()}
      />
      {viewMode === '3d' ? (
        <>
          <IconButton
            icon="refresh"
            label="Auto-rotate"
            shortcut={reducedMotion ? undefined : 'Space'}
            size="md"
            pressed={autoRotate}
            disabledReason={
              reducedMotion
                ? 'Off because Reduce motion is on. Turn it off in Settings to spin the map.'
                : undefined
            }
            onClick={() => setAutoRotate((v) => !v)}
          />
          <IconButton
            icon="layers"
            label="Show connections"
            size="md"
            pressed={showEdges}
            onClick={() => setShowEdges((v) => !v)}
          />
          <IconButton
            icon="tag"
            label="Regions"
            size="md"
            pressed={showRegions && Boolean(regionView)}
            disabledReason={regionView ? undefined : 'The regions are not ready yet'}
            onClick={() => setShowRegions((v) => !v)}
            data-testid="toggle-regions"
          />
        </>
      ) : null}
      {viewMode === 'axis' || topW >= THEME_SWITCH_W ? null : (
        <ThemeSwitch
          compact
          grouping={grouping}
          onChange={changeGrouping}
          sources={db.member_count}
        />
      )}
      <Popover
        label="How to move the view"
        side="top"
        align="start"
        trigger={<IconButton icon="help" label="How to move the view" size="md" />}
      >
        <div className="sp-obs-view-hint" data-testid="view-hint">
          <p className="t-16 sp-obs-view-hint__title">
            {viewMode === '3d'
              ? 'Moving the 3D map'
              : viewMode === 'overview'
                ? 'Moving the Overview'
                : viewMode === 'axis'
                  ? 'Moving the axis strip'
                  : 'Moving the chart'}
          </p>
          {viewMode === '3d' ? (
            <ul>
              <li>Drag to turn the whole space; Shift-drag or right-drag to move it.</li>
              <li>
                Scroll to zoom toward the pointer, as far in as you like. Click a point to select
                it.
              </li>
              <li>
                W A S D fly, Q and E move down and up. Arrow keys turn, + and {'−'} zoom, R resets.
              </li>
              <li>
                Close up, the nearest neighbours of the selected or hovered point are labelled.
              </li>
              <li>Space spins it; [ and ] step through the results.</li>
              <li>
                The regions button names the regions of the map; Colour: map region tints them.
              </li>
            </ul>
          ) : viewMode === 'overview' ? (
            <ul>
              <li>Drag to move the map. Scroll to zoom toward the pointer.</li>
              <li>
                Click a region name, or the empty space inside an outline, to select its passages.
                Then save them as a group or open them in Compose.
              </li>
              <li>
                Zoomed out the large regions are named; zoom in for the smaller ones inside them.
              </li>
              <li>Arrow keys move, + and {'−'} zoom, R resets, [ and ] step through results.</li>
            </ul>
          ) : viewMode === 'axis' ? (
            <ul>
              <li>Each dot is a passage, placed by how far toward one end of the axis it reads.</li>
              <li>Ctrl and scroll to zoom along the line; drag to pan when zoomed.</li>
              <li>Left and right arrow keys move the selection along the line.</li>
              <li>+ and {'−'} zoom, R resets, [ and ] step through the results.</li>
            </ul>
          ) : (
            <ul>
              <li>Scroll to move between sources.</li>
              <li>Ctrl and scroll to zoom along the text; drag to pan when zoomed.</li>
              <li>Arrow keys pan, + and {'−'} zoom, R resets.</li>
              <li>[ and ] step through the results.</li>
            </ul>
          )}
        </div>
      </Popover>
    </div>
  );

  return (
    <div
      className="sp-obs-explore"
      data-testid="explorer"
      style={mapStyle.cssVars as React.CSSProperties}
    >
      <div className="sp-obs-left">
        {badQuery && !spec ? (
          <p className="sp-obs-notice" role="status" data-testid="bad-query">
            The query in that link could not be read, so nothing was searched. Type one below.
          </p>
        ) : null}
        {groupMode && group ? (
          <div className="sp-obs-banner" role="status" data-testid="group-banner">
            <span>
              Saved group {'\u201c'}
              {group.name}
              {'\u201d'} {'\u00b7'} read-only
              {group.excluded_count > 0 ? ` \u00b7 ${group.excluded_count} left out` : ''}.{' '}
              {group.description}
            </span>
            <Button
              size="sm"
              variant="secondary"
              icon="refresh"
              onClick={() => leaveGroup(group.query)}
            >
              Re-run as new query
            </Button>
          </div>
        ) : null}
        <QueryBar
          ref={barRef}
          choice={groupMode && group ? `grp:${group.id}` : `db:${dbId}`}
          choices={choices}
          onChoose={choose}
          dbId={dbId}
          sources={sourceOptions}
          groups={mineGroups}
          regions={regionsQ.data?.status === 'ready' ? regionsQ.data.regions : undefined}
          onSubmit={submit}
          onClear={clearQuery}
          onSaveLabel={() => setLabelDialog({ mode: 'examples' })}
          readOnly={groupMode}
          busy={busy}
          below={
            <FilterBar
              chips={flt.chips}
              draft={flt.draft}
              onDraft={flt.setDraft}
              onApply={applyMust}
              onClearChip={flt.clearChip}
              readOnly={groupMode}
            />
          }
          trailing={
            <HistoryControls
              dbId={dbId}
              canBack={canBack}
              canForward={canForward}
              onBack={goBack}
              onForward={goForward}
              onRestore={fromHistory}
              open={historyOpen}
              onOpenChange={setHistoryOpen}
            />
          }
        />
        <div className="sp-obs-tools">
          <FiltersPanel
            facets={flt.facets}
            loading={flt.loading}
            error={flt.error}
            onRetry={flt.refetch}
            filters={flt.effective}
            onChange={flt.setFilters}
            selection={selection}
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
            bodyHost={fltHost}
            extra={
              liveLabel && liveLabel.threshold > 0 ? (
                <span className="sp-lbl-filter t-meta" data-testid="label-filter-note">
                  Label {'“'}
                  {labelList.find((l) => l.id === liveLabel.id)?.name ?? ''}
                  {'”'}: {ordinal(liveLabel.threshold)} percentile and up
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setActiveLabel({ id: liveLabel.id, threshold: 0 })}
                    data-testid="label-filter-clear"
                  >
                    Clear
                  </Button>
                </span>
              ) : null
            }
          />
          <div className="sp-obs-actions" role="toolbar" aria-label="Results">
            <Button
              size="sm"
              icon="save"
              variant="secondary"
              onClick={() => sac.save(saveContext(), { sig: currentSig() })}
              disabledReason={
                groupMode
                  ? 'This group is already saved'
                  : canSave
                    ? undefined
                    : (noReason ?? 'Run a query first')
              }
              title="Save group…"
            >
              Save group…
            </Button>
            <Button
              size="sm"
              icon="pin"
              variant="secondary"
              onClick={() => void pin()}
              disabledReason={noReason}
              title="Pin to compare"
            >
              Pin to compare
            </Button>
            <Menu actions={copyActions} onAction={(a) => void copy(a)} align="start">
              <Button
                size="sm"
                icon="copy"
                variant="secondary"
                disabledReason={noReason}
                iconRight="chevron-down"
                title="Copy"
              >
                Copy
              </Button>
            </Menu>
            <Button
              size="sm"
              icon="edit"
              variant="secondary"
              onClick={openCompose}
              disabledReason={
                groupMode ? undefined : canSave ? undefined : (noReason ?? 'Run a query first')
              }
              title="Open in Compose"
            >
              Open in Compose
            </Button>
          </div>
        </div>
        <div
          className="sp-obs-viewer"
          data-testid="viewer"
          data-view={viewMode}
          data-grouping={grouping}
        >
          <div
            className="sp-obs-viewer__top"
            ref={topRef}
            data-compact={(compactTop && topW >= TOP_NOWRAP_W) || undefined}
          >
            <Segmented<ObserveView>
              label="Map view"
              size="sm"
              value={viewMode}
              onValueChange={setViewMode}
              options={[
                { value: '3d', label: '3D' },
                {
                  value: '2d',
                  label: 'Positions',
                  title: 'Where passages sit along each source, and how well they match',
                },
                { value: 'overview', label: 'Overview' },
                ...(axisOn
                  ? [
                      {
                        value: 'axis' as const,
                        label: 'Axis',
                        title:
                          'Show the axis as a line: every passage at its score between the two ends',
                      },
                    ]
                  : []),
              ]}
            />
            <Select
              label="Colour by"
              size="sm"
              value={colourShown}
              onValueChange={(v) => setColourBy(v as ColourBy)}
              options={colourOptions}
            />
            <MapAppearanceButton
              compact={compactTop}
              context={{
                view: viewMode,
                hasResults: hits.length > 0,
                axisSearch: poles !== null,
                regionColours: colourShown === 'region',
                colourLabel:
                  colourShown === 'rank'
                    ? null
                    : (colourOptions
                        .find((o) => o.value === colourShown)
                        ?.label.replace(/^Colour: /, '') ?? 'another colouring'),
              }}
            />
            {viewMode === 'axis' ? (
              <Switch
                label="Words on the line"
                checked={themeSession.axisWords}
                onCheckedChange={(v) => updateThemes({ axisWords: v })}
                data-testid="axis-words-toggle"
              />
            ) : null}
            {viewMode === 'axis' || topW < THEME_SWITCH_W ? null : (
              <ThemeSwitch
                grouping={grouping}
                onChange={changeGrouping}
                sources={db.member_count}
                showAside={topW >= THEME_ASIDE_W}
              />
            )}
            {viewMode === '3d' ? (
              <LayoutSwitch
                choice={layoutChoice}
                compact={iconSwitch}
                selectedOnly={selectedSwitch}
                showMethod={!compactTop}
              />
            ) : null}
            {viewMode === '2d' && (hiddenLanes > 0 || showAll) ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setShowAll((v) => !v)}
                data-testid="show-all-sources"
              >
                {showAll
                  ? 'Hide sources without results'
                  : `Show all sources (${hiddenLanes} hidden)`}
              </Button>
            ) : null}
          </div>
          <div className="sp-obs-stage">
            {/* The open Filters panel floats here, over the top of the map, so the map keeps its height. */}
            <div className="sp-obs-flthost" ref={setFltHost} />
            {overlayTools ? viewTools : null}
            {viewMode === '3d' || viewMode === 'overview' ? (
              <MapJobCard
                dbId={dbId}
                grouping={grouping}
                mode={layoutChoice.mode}
                view={viewMode === 'overview' ? 'regions' : 'map'}
                map={mapQ.data}
                regions={regionsQ.data}
              />
            ) : null}
            {mapQ.isLoading ? (
              <div className="sp-obs-viewer__state" role="status">
                Loading the map of every passage{'\u2026'}
              </div>
            ) : mapQ.isError || !map ? (
              <div className="sp-obs-viewer__state">
                <ErrorState
                  message="The map could not be loaded."
                  onRetry={() => void mapQ.refetch()}
                />
              </div>
            ) : viewMode === 'overview' ? (
              regionView ? (
                <MapViewOverviewGuarded
                  ref={viewRef}
                  map={map}
                  regions={regionView}
                  hits={hits}
                  selectedId={selectedId}
                  selectedRegion={regionSel?.id ?? -1}
                  presence={presenceById}
                  colourBy={colourShown}
                  pointColours={pointColours}
                  dim={dim}
                  onSelect={select}
                  onSelectRegion={selectRegion}
                  onStep={step}
                  info={info}
                />
              ) : (
                <div className="sp-obs-viewer__state" role="status" data-testid="overview-state">
                  {regionsQ.isError
                    ? 'The regions could not be loaded.'
                    : regionsQ.data?.status === 'failed'
                      ? 'The regions could not be worked out for this database.'
                      : regionsQ.data?.status === 'unavailable'
                        ? 'The Overview needs at least 50 passages. Use the 3D map or the Positions view for this database.'
                        : 'Working out the regions\u2026'}
                </div>
              )
            ) : viewMode === 'axis' && poles ? (
              <MapViewAxis
                ref={viewRef}
                map={map}
                hits={hits}
                allScores={live?.all_scores}
                poles={poles}
                selectedId={selectedId}
                colourBy={colourShown}
                pointColours={pointColours}
                dim={dim}
                onSelect={select}
                onStep={step}
                info={info}
                words={axisWordsProp}
              />
            ) : viewMode === '3d' ? (
              <MapView3DGuarded
                ref={viewRef}
                map={map}
                hits={hits}
                selectedId={selectedId}
                colourBy={colourShown}
                showEdges={showEdges}
                autoRotate={autoRotate}
                onToggleRotate={() => !reducedMotion && setAutoRotate((v) => !v)}
                onSelect={select}
                onStep={step}
                info={info}
                allScores={live?.all_scores}
                poles={poles}
                pointColours={pointColours}
                dim={dim}
                regions={regionView}
                showRegions={showRegions}
                onSelectRegion={selectRegion}
                initialCamera={camera.current}
                onCameraChange={onCameraChange}
              />
            ) : (
              <MapView2D
                ref={viewRef}
                map={map}
                hits={hits}
                allScores={live?.all_scores}
                sourceStats={live?.sources}
                titles={titles}
                axis={
                  spec?.kind === 'axis'
                    ? { negative: spec.negative, positive: spec.positive }
                    : null
                }
                selectedId={selectedId}
                colourBy={colourShown}
                pointColours={pointColours}
                dim={dim}
                regions={regionView}
                theme={themeRegion}
                onTheme={setThemeId}
                showAllSources={showAll}
                onSelect={select}
                onStep={step}
                info={info}
              />
            )}
          </div>
          <div className="sp-obs-viewer__foot">
            {overlayTools ? null : viewTools}
            {map && (!noQuery || labelLegend || scheme) ? (
              <Legend
                label={labelLegend}
                colourBy={
                  colourShown === 'region' || colourShown === 'label' ? 'rank' : colourShown
                }
                hits={hits}
                lanes={lanes}
                view={viewMode === '2d' ? '2d' : '3d'}
                poles={
                  (viewMode === '3d' || viewMode === 'axis') && live?.all_scores ? poles : null
                }
                scheme={scheme}
                chosen={scheme?.filterKey ? (flt.effective[scheme.filterKey] ?? []) : []}
                onPickValue={(v) => {
                  if (scheme?.filterKey)
                    flt.setFilters(toggleValue(flt.effective, scheme.filterKey, v));
                }}
              />
            ) : (
              <span className="t-meta">
                Every passage is one point. Run a query to light up the results.
              </span>
            )}
            {colourShown === 'region' && regionView ? <RegionLegend view={regionView} /> : null}
          </div>
        </div>
      </div>
      {themeSession.panel === 'themes' ? (
        <ThemeWordsPanel
          dbId={dbId}
          sources={sourceOptions}
          session={themeSession}
          onSession={updateThemes}
          currentSearch={spec?.kind === 'text' ? spec.text : null}
          switcher={panelSwitch}
          onShowPassages={showThemePassages}
          onOpenPassage={openThemePassage}
        />
      ) : (
        <PassagesPanel
          switcher={panelSwitch}
          hits={hits}
          spec={spec}
          queryText={friendlyQuery(
            groupMode
              ? (group?.query_text ?? '')
              : (live?.display ?? (spec ? display(spec, titles) : '')),
          )}
          model={groupMode ? (group?.model ?? db.model) : (live?.model ?? db.model)}
          groupName={group?.name}
          topN={topN}
          perSource={perSource}
          diversify={diversify}
          onDiversify={setDiversify}
          onLike={addExample}
          readOnly={groupMode}
          busy={busy || (groupMode && groupQ.isLoading)}
          notice={notice}
          error={
            run.isError && !groupMode
              ? { message: run.error.message, code: (run.error as { code?: string }).code }
              : undefined
          }
          onRetry={() => void run.refetch()}
          axis={axisEnds}
          selectedId={selectedId}
          excluded={excluded}
          preview={preview}
          ran={ran}
          intro={noQuery ? intro : undefined}
          sections={
            <>
              <LabelsSection
                dbId={dbId}
                labels={labelList}
                loading={labelsQ.isLoading}
                error={labelsQ.isError ? labelsQ.error.message : undefined}
                onRetry={() => void labelsQ.refetch()}
                active={liveLabel}
                onActive={setActiveLabel}
                scores={{
                  data: labelScores,
                  loading: labelScoresQ.isLoading,
                  error: labelScoresQ.isError ? labelScoresQ.error.message : undefined,
                  onRetry: () => void labelScoresQ.refetch(),
                }}
                tray={{ like: trayLike, unlike: trayUnlike }}
                onNewFromTray={() => setLabelDialog({ mode: 'examples' })}
                onNewFromTag={() => setLabelDialog({ mode: 'seed' })}
                onRename={(l) => setLabelDialog({ mode: 'details', label: l })}
                colouring={colourShown === 'label'}
                onColouring={(on) => setColourBy(on ? 'label' : 'rank')}
                selectedId={selectedId}
                onSelect={select}
              />
              {showWordsNote(wordsSel) ? (
                <p className="t-meta sp-obs-kw-note" data-testid="kw-note">
                  {NO_SELECTION_NOTE}
                </p>
              ) : null}
              {kwInput || missing.length > 0 ? (
                <>
                  {kwInput ? (
                    <DistinctiveWords
                      label={selectionLabel(wordsSel, regionSel ? regionName(regionSel) : '')}
                      data={kwQ.data}
                      loading={kwQ.isFetching}
                      error={kwQ.isError ? kwQ.error.message : undefined}
                      onRetry={() => void kwQ.refetch()}
                      picked={picks}
                      // Search results: picking a word would run the search again over other passages, so the words
                      // are shown only (see DistinctiveWords).
                      onPick={isSearchResults(wordsSel) ? undefined : pickWord}
                      onSave={() => sac.save(saveContext(), { sig: currentSig() })}
                      saveDisabledReason={canSave ? undefined : (noReason ?? 'Run a query first')}
                    />
                  ) : null}
                  {regionView ? (
                    <MissingRegions
                      missing={missing}
                      byId={regionView.byId}
                      onRun={readWithoutFilters}
                    />
                  ) : null}
                </>
              ) : null}
            </>
          }
          regionName={regionNameOf}
          requiredWords={requiredWords(flt.must)}
          filterNote={restrictionNote(flt.only?.length, flt.must)}
          onTopN={(n) => {
            regionCount.current = false;
            setTopN(n);
          }}
          onPerSource={setPerSource}
          onSelect={select}
          onLocate={locate}
          onRelated={findRelated}
          onToggleExclude={toggleExclude}
          onSave={() => sac.save(saveContext(), { sig: currentSig() })}
          saveDisabledReason={
            groupMode
              ? 'This group is already saved'
              : canSave
                ? undefined
                : (noReason ?? 'Run a query first')
          }
        />
      )}
      {sac.dialog}
      <SaveLabelDialog
        open={labelDialog !== null}
        onOpenChange={(o) => !o && setLabelDialog(null)}
        mode={labelDialog?.mode ?? 'examples'}
        dbId={dbId}
        like={trayIds.like}
        unlike={trayIds.unlike}
        facets={flt.facets}
        label={labelDialog?.label}
        onSaved={(l) => {
          if (labelDialog?.mode !== 'details') {
            setActiveLabel({ id: l.id, threshold: 0 });
            setColourBy('label');
          }
          toast({
            title:
              labelDialog?.mode === 'details'
                ? 'Label renamed.'
                : `Saved the label “${l.name}”. Every passage is ranked by it.`,
            tone: 'success',
          });
        }}
      />
    </div>
  );
}
