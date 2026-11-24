/**
 * Reusable mark and passage effects (S5), shared with the Zines studio.
 *
 * Everything exported here is pure: props in, DOM out, no API calls, no canvas, so it prints through Chromium.
 *
 *   <InkFilters />                 render once in any document that may show the "Ink bleed" style
 *   <MarkedText />                 text with changed words drawn in a MarkEffect (and optional format runs)
 *   <PassageText />                passage text with source words marked in a PassageEffect
 *   <CitationNotes />              the footnote list for citations placed as "notes"
 *   resolveEffects(...)            format.block.effects (+ the variant's engine themes) -> a full EffectsConfig
 *   effectsPayload(cfg)            an EffectsConfig -> the object to store in format.block.effects
 *   BUILTIN_PRESETS, allPresets()  Quiet underline, Pink overprint, Struck through, Yellow bleed, plus the user's saved presets
 *   sentenceContext(doc)           the citations of a text grouped by sentence (the zine studio builds on it)
 *   effectScopeStyle(cfg)          CSS variables for the text settings and the "Keep text tidy" line height
 *   markParts / passageParts       class names and CSS variables (use these to decorate your own DOM)
 *   highlightStyle(fill)           CSS for a user highlight, with a contrasting ink
 *   inkFor / inkOnFill             contrasting ink for any fill, in the app theme or a zine's own paper
 *
 * Zines pass their own RenderContext (the zine paper, never the app theme):
 *   <MarkedText context={{ ground: '#f7f3ea', blend: 'multiply' }} ... />
 */
export { MarkedText, CitationNotes } from './MarkedText';
export type { MarkedTextProps } from './MarkedText';
export { PassageText } from './PassageText';
export type { PassageTextProps } from './PassageText';
export { InkFilters } from './InkFilters';
export {
  markParts,
  passageParts,
  bleedLevel,
  BLEED_LEVELS,
  effectScopeStyle,
  markLeadingExtra,
  pxLength,
  grainImage,
  ghostOpacity,
  GHOST_MIN_CONTRAST,
  passageShape,
  PASSAGE_KINDS,
  passageKindsFor,
} from './parts';
export { markReason, passageReason } from './applies';
export type { Reason } from './applies';
export { paragraphSpans, sentenceContext, sentenceSpans } from './sentenceContext';
export type { PassageRef, SentenceCitation, SentenceContext, SentenceDoc } from './sentenceContext';
export { citationRange, layoutCitationMargins, useCitationMargins } from './citationMargins';
export type { MarkParts, PassageParts, PassageHighlight, PassageKind } from './parts';
export { buildBefore, buildAfter } from './dom';
export { runStyle } from './runStyle';
export {
  inkFor,
  inkOnFill,
  fillOnGround,
  highlightStyle,
  legibleFill,
  fadedColour,
  withAlpha,
  DARK_INK,
  LIGHT_INK,
} from './ink';
export {
  BLEND_MODES,
  BORDER_STYLES,
  FX_RANGE,
  MARK_STYLES,
  PASSAGE_STYLES,
  MARK_DEFAULTS,
  STYLE_BOX,
  TEXT_DEFAULTS,
  PASSAGE_DEFAULTS,
  ENGINE_MARK_THEMES,
  DRAW_NEUTRAL,
  FILL_STYLES,
  PASSAGE_THEMES,
  STANDING_LEADING_BUMP,
  GHOST_ROOM,
  EFFECT_COLOUR_KEYS,
  LIGHT_CONTEXT,
  NIGHT_CONTEXT,
} from './types';
export type {
  MarkStyle,
  PassageStyle,
  MarkEffect,
  DrawEffect,
  PassageEffect,
  EffectsConfig,
  TextEffect,
  BlendMode,
  BorderStyle,
  MarkLike,
  RenderContext,
  CitationPlacement,
  StyleInfo,
} from './types';
export {
  BUILTIN_PRESETS,
  EFFECT_PALETTES,
  allPresets,
  applyPreset,
  deleteUserPreset,
  effectsPayload,
  engineThemeFor,
  loadUserPresets,
  resolveEffects,
  saveUserPreset,
} from './presets';
export type { EffectPreset } from './presets';
