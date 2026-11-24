import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLabels } from '../../../api/queries';
import { useSavedThemes } from '../../observe/themeApi';
import type { SteerIn } from '../deps';
import { NO_STEER, activeSteer, readSteer, steerOf, writeSteer } from '../lib/steer';
import type { SteerChoice, SteerState } from '../lib/steer';

export interface Steering {
  state: SteerState;
  /** The theme or label of the choice is not in this group's database (the group changed): nothing steers until another is chosen. */
  missing: boolean;
  /** What a swap and the candidate list carry now: null while steering is off or the choice cannot be used. */
  steer: SteerIn | null;
  /** What the meter measures toward: the choice, whether or not steering is on. */
  target: SteerIn | null;
  name: string;
  on: boolean;
  setOn: (on: boolean) => void;
  choose: (choice: SteerChoice | null) => void;
  themes: readonly { id: string; name: string }[];
  labels: readonly { id: string; name: string }[];
  loading: boolean;
}

/**
 * Theme steering for one text (R11 3C). The choice and the switch are kept per text in the browser's storage: a poem is
 * worked toward one theme at a time, and another text starts with steering off. The saved themes and labels are those of
 * the group's database; a choice made in another database is set aside, not sent.
 */
export function useSteering(textId: string, dbId: string | undefined): Steering {
  const [state, setState] = useState<SteerState>(() => readSteer(textId));
  useEffect(() => setState(readSteer(textId)), [textId]);
  const themesQ = useSavedThemes(dbId);
  const labelsQ = useLabels(dbId);
  const themes = useMemo(() => themesQ.data ?? [], [themesQ.data]);
  const labels = useMemo(() => labelsQ.data ?? [], [labelsQ.data]);
  const loading = Boolean(dbId) && (themesQ.isPending || labelsQ.isPending);

  const choice = state.choice;
  const missing = useMemo(() => {
    if (!choice || choice.kind === 'phrases') return false;
    if (!dbId || loading) return false;
    const list = choice.kind === 'theme' ? themes : labels;
    return !list.some((x) => x.id === choice.id);
  }, [choice, dbId, labels, loading, themes]);

  const commit = useCallback(
    (next: SteerState) => {
      setState(next);
      writeSteer(textId, next);
    },
    [textId],
  );
  const setOn = useCallback(
    (on: boolean) => commit({ ...state, on: on && state.choice !== null }),
    [commit, state],
  );
  const choose = useCallback(
    (c: SteerChoice | null) => commit({ on: c ? state.on : false, choice: c }),
    [commit, state.on],
  );
  const target = missing || !dbId ? null : steerOf(choice);
  const steer = missing || !dbId ? null : activeSteer(state);
  // the name of a saved choice follows a rename
  const live =
    choice && choice.kind !== 'phrases'
      ? (choice.kind === 'theme' ? themes : labels).find((x) => x.id === choice.id)
      : undefined;
  return {
    state,
    missing,
    steer,
    target,
    name: live?.name ?? choice?.name ?? '',
    on: steer !== null,
    setOn,
    choose,
    themes,
    labels,
    loading,
  };
}

export { NO_STEER };
