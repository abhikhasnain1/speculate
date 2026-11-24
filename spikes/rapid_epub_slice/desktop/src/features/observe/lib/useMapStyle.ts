import { useMemo } from 'react';
import { useObserveStore } from '../store';
import { resolveStyle, type MapStyle } from './appearance';
import { useResolvedTheme } from './hooks';

/** The map appearance the person chose, resolved for the theme that is showing. */
export function useMapStyle(): MapStyle {
  const appearance = useObserveStore((s) => s.appearance);
  const theme = useResolvedTheme();
  return useMemo(() => resolveStyle(appearance, theme), [appearance, theme]);
}
