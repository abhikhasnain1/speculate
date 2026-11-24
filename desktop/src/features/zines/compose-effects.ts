// Thin adapter over S5's pure effect components (desktop/src/features/compose/effects). Compose owns those files; zines
// only import them from here so a change of their surface is a one-file fix.
export {
  MarkedText,
  CitationNotes,
  PassageText,
  InkFilters,
  resolveEffects,
  markLeadingExtra,
  highlightStyle,
  inkFor,
  LIGHT_CONTEXT,
  FILL_STYLES,
  GHOST_ROOM,
  STANDING_LEADING_BUMP,
  EFFECT_COLOUR_KEYS,
} from '../compose/effects';
export type { MarkLike, PassageHighlight, EffectsConfig, RenderContext } from '../compose/effects';
