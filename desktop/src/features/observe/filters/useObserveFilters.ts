import { useCallback, useMemo, useState } from 'react';
import { useFacets } from '../../../api/queries';
import type { Facets, MustContain } from '../../../api/types';
import {
  NO_FILTERS,
  allChips,
  cleanFilters,
  clearField,
  effectiveFilters,
  isActive,
  matchingSources,
  onlySources,
  type Chip,
  type FilterState,
} from './algebra';
import { EMPTY_DRAFT, mustOf, type MustDraft } from './FilterBar';

/** What a remembered query keeps of the filters. */
export interface FilterSnapshot {
  filters: FilterState;
  must: MustContain | null;
}

export interface ObserveFilters {
  facets: Facets | null;
  loading: boolean;
  error: string | undefined;
  refetch(): void;
  /** What was chosen (kept as chosen, even when a value has since disappeared). */
  filters: FilterState;
  /** The part of it the facets still answer: this is what the query and the map use. */
  effective: FilterState;
  /** The applied Must contain. */
  must: MustContain | null;
  draft: MustDraft;
  setDraft(d: MustDraft): void;
  setFilters(next: FilterState): void;
  /** Applies the draft (Enter in the field, or Search). Returns what is applied. */
  commitDraft(): MustContain | null;
  /** Sets the applied Must contain (and the field with it), e.g. from a word picked in Distinctive words. */
  applyMust(m: MustContain | null): void;
  clearChip(chip: Chip): void;
  clearAll(): void;
  /** Puts remembered filters back (Back, Forward, History). */
  restore(snap: Partial<FilterSnapshot> | undefined): void;
  /** Source ids for `only_sources`, or undefined when nothing is filtered. */
  only: string[] | undefined;
  /** The sources that pass the filters (null: no filter). */
  matching: Set<string> | null;
  /** False while a filter waits for the facets to load (the query must not run unfiltered meanwhile). */
  ready: boolean;
  chips: Chip[];
  snapshot(): FilterSnapshot;
  /** True when anything restricts the query. */
  restricted: boolean;
}

/**
 * Observe's filter state for one database: the chosen field values, the applied and drafted Must contain, and what
 * follows from them (the ids for `only_sources`, the matching sources for dimming, the chips). Lives as long as the
 * explorer; Back, Forward and History put it back through {@link ObserveFilters.restore}.
 */
export function useObserveFilters(
  dbId: string,
  /** What the filters start as (a restored session); nothing when absent. */
  initial?: Partial<FilterSnapshot>,
): ObserveFilters {
  const q = useFacets(dbId);
  const facets = q.data ?? null;
  const [filters, setFiltersState] = useState<FilterState>(() => cleanFilters(initial?.filters));
  const [must, setMust] = useState<MustContain | null>(initial?.must ?? null);
  const [draft, setDraft] = useState<MustDraft>(() =>
    initial?.must ? { text: initial.must.text, mode: initial.must.mode } : EMPTY_DRAFT,
  );

  const effective = useMemo(() => effectiveFilters(facets, filters), [facets, filters]);
  const only = useMemo(() => onlySources(facets, effective), [facets, effective]);
  const matching = useMemo(
    () => (facets && isActive(effective) ? matchingSources(facets, effective) : null),
    [facets, effective],
  );
  const chips = useMemo(() => allChips(facets, effective, must), [facets, effective, must]);

  const setFilters = useCallback((next: FilterState) => setFiltersState(cleanFilters(next)), []);
  const commitDraft = useCallback(() => {
    const m = mustOf(draft);
    setMust(m);
    return m;
  }, [draft]);
  const applyMust = useCallback((m: MustContain | null) => {
    setMust(m);
    setDraft(m ? { text: m.text, mode: m.mode } : EMPTY_DRAFT);
  }, []);
  const clearAll = useCallback(() => {
    setFiltersState(NO_FILTERS);
    setMust(null);
    setDraft(EMPTY_DRAFT);
  }, []);
  const clearChip = useCallback((chip: Chip) => {
    if (chip.id === 'must') {
      setMust(null);
      setDraft(EMPTY_DRAFT);
    } else setFiltersState((cur) => clearField(cur, chip.field));
  }, []);
  const restore = useCallback((snap: Partial<FilterSnapshot> | undefined) => {
    const m = snap?.must ?? null;
    setFiltersState(cleanFilters(snap?.filters));
    setMust(m);
    setDraft(m ? { text: m.text, mode: m.mode } : EMPTY_DRAFT);
  }, []);

  const hasChoice = isActive(filters);
  return {
    facets,
    loading: q.isLoading,
    error: q.isError ? q.error.message : undefined,
    refetch: () => void q.refetch(),
    filters,
    effective,
    must,
    draft,
    setDraft,
    setFilters,
    commitDraft,
    applyMust,
    clearChip,
    clearAll,
    restore,
    only,
    matching,
    ready: !hasChoice || facets !== null,
    chips,
    snapshot: () => ({ filters: cleanFilters(filters), must }),
    restricted: only !== undefined || must !== null,
  };
}
