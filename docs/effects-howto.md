# Adding an effect parameter or a style

How the effects are built, and the ordered checklist for changing them. The code is in
`spikes/rapid_epub_slice/desktop/src/features/compose/effects/` (paths below are relative to it unless they start with
`src/` or `tests/`). Compose, the zine studio, the Context frames and print all draw through this one set of files.

## The model in one minute

- **Three effect objects**, stored in `format.block.effects` as `{ preset, marks, passages, text }`:
  - `MarkEffect` (`types.ts`): how a changed word looks. Style, colour, opacity, the style's own sliders, then the
    shared drawing fields.
  - `PassageEffect`: how a source word looks in its passage. Theme, colour, opacity, outline thickness, trail length, then
    **the same shared drawing fields**.
  - `TextEffect`: weight, word spacing, paragraph spacing, indent.
- **`DrawEffect`** is the shared set (box, border, shadow, misregistration, bleed, grain, roughness, wobble, skew, jitter,
  blend, overprint, tidy). One routine, `drawVars` in `parts.ts`, turns it into CSS variables for both marks and passages.
- **Defaults**: `MARK_DEFAULTS[style]`, `PASSAGE_DEFAULTS`, `TEXT_DEFAULTS` (`types.ts`). A new field's default must draw
  exactly what existed before it (zero, `false`, `'auto'`), so stored effects from before it look the same.
- **Ranges**: `FX_RANGE` (`types.ts`) is the one table of limits. The panel's sliders and `resolveEffects` both read it.
- **What a style needs**: `applies.ts` (`markReason`, `passageReason`) says which controls do nothing for which style, with
  the reason. The panel disables those controls and shows the reason; it never hides them.
- **Px and zines**: values stored in px are drawn by `pxLength(n, emBase)`. Compose passes no `emBase` (plain px); a zine
  frame passes Compose's block size, so every px value becomes em of the frame's own text and keeps its proportions.
- **Shared constants** are exported once from `types.ts`: `STANDING_LEADING_BUMP`, `GHOST_ROOM`, `FILL_STYLES`,
  `PASSAGE_THEMES`, `EFFECT_COLOUR_KEYS`. Import them; never write the number or list again.

## Adding a parameter (a new number, switch or choice)

Work in this order. The compiler and `tests/unit/compose/effects-guard.test.tsx` tell you what is still missing.

1. **Type and default** (`types.ts`). Add the field to `DrawEffect` if marks and passage highlights both get it, or to
   `MarkEffect` / `PassageEffect` / `TextEffect` if it belongs to one. Add its default (for a `DrawEffect` field, add it to
   `DRAW_NEUTRAL`; the compiler stops at `MARK_DEFAULTS` and `PASSAGE_DEFAULTS` until you do).
   - *Compiler catches:* a missing default in any defaults object.
2. **Range** (`FX_RANGE`, `types.ts`) for a number. The key is the field name.
   - *Guard test catches:* "numeric field has no FX_RANGE entry".
3. **Resolve it** (`presets.ts`). For a `DrawEffect` number, add its name to `DRAW_NUMBERS` (it is then clamped for marks and
   passages alike); a choice or switch goes in `resolveDraw`. For a field of one effect only, add it to that object in
   `resolveEffects`, through `ranged(...)` with its `FX_RANGE` entry. Never use a bare `num()` for a bounded field.
   - *Guard test catches:* a value that is not clamped, or not read back after `effectsPayload` -> JSON -> `resolveEffects`.
4. **Draw it** (`parts.ts`). Put the CSS variable (or class) in `drawVars` (shared) or `effectVars` / `passageParts` (one).
   Lengths go through `L(...)` (`pxLength`) so a zine scales them; lines that need room above and below go into
   `markLeadingExtra`.
   - *Guard test catches:* a field that changes no output where `applies.ts` says it applies, and a normalised value that
     differs between Compose and a zine frame (px scaled by the Compose block size).
5. **Style it** (`effects.css`). Read the variable. Em fallbacks only (`0.0556em`, never `1px`), so a zine frame scales them.
   Marks use `.fx-mark--*`, passages `.fx-pass--*`; the layer, transform and overprint rules are shared.
6. **Say where it does nothing** (`applies.ts`): add a case to `markReason` and/or `passageReason` for each style that does
   not use the field. The reason is one short line.
   - *Guard test catches:* both ways. A field the table lets through that changes nothing, and a field it refuses that does
     change the output.
7. **Put a control in the panel** (`ui/EffectsEditor.tsx`). A shared field goes in `BoxFields` or `ExperimentalFields` (both
     tabs get it); a one-effect field goes in its own section. Use `FxField` (name it as the label), pass
     `disabled={reason(f) !== null}` and `disabledHint={reason(f)}`. Add a reset key if the section resets it.
   - *Guard test catches:* "no control in the panel for ..." (add the label to `LABEL` in the guard test), and a refused
     field whose control is not disabled or does not say why.
8. **Colours.** If the new field holds a colour, name it one of `EFFECT_COLOUR_KEYS` (`color`, `fill`, `stroke`,
   `highlight`, `background`, `bg`). A riso zine converts exactly those keys to its inks: the zine remapper
   (`zines/riso.ts`), the mock (`mock/zine-riso.ts`) and the engine (`engine/wisp_slice/v2/zines/model2.py`
   `COLOUR_KEYS`) all use that one list. Changing the list means changing the engine tuple too; the guard test compares them.
   A field that is not a colour must not use one of those names.
9. **Line height.** If the effect grows the box above or below the line, add it to `markLeadingExtra` (marks). The zine
   frames read the same function, so a frame keeps its lines apart too. The standing 0.1 comes from
   `STANDING_LEADING_BUMP`; a ghost word's room from `GHOST_ROOM` (via `--fx-ghost-room`).
10. **Zines.** Nothing to add for a field drawn through `markParts` / `passageParts`: composition frames, Context frames
    (replaced, sentences, passages), the legacy paragraph-group context and print all call them with `emBase`. Only if the
    field needs a new element or a different layout path do `zines/render/FrameView.tsx` and `ContextBody.tsx` change; when
    they do, the frame's `contentKey` must include the new setting (see `contextContentKey`) so the fit routine measures
    again.
11. **Tests.** The guard covers the common ground. Add a case to `tests/unit/compose/effects-controls.test.tsx` if the
    field has a special rule (a legacy migration, a floor, a cap). Add to `tests/e2e/compose/effects-guard.spec.ts` only if
    it needs the real browser (layout, timing).
12. **Docs.** Update the Effects paragraph in `src/features/wiki/articles/compose.md` (and `zines.md` if the zine panel
    changes).

## Adding a mark style

1. `MarkStyle` and `MARK_STYLES` (`types.ts`): id, label, hint, `params` (which of `thickness`, `offset`, `radius`,
   `ghostOpacity`, `citations` it uses). `STYLE_BOX` holds its default box; `MARK_DEFAULTS` its defaults.
   - *Compiler catches:* every `Record<MarkStyle, ...>` that lacks it.
2. If it is a filled shape, add it to `FILL_STYLES` (it then takes grain, roughness, a layer and overprint everywhere).
3. `effectVars` and `markParts` (`parts.ts`): add its `case`; `effects.css`: its `.fx-mark--<id>` rules, em fallbacks only.
4. `applies.ts`: nothing to add if its `params` are right (the table reads them); add a case for any field it ignores.
5. Engine: only the six `ENGINE_MARK_THEMES` exist in the engine's `mark_theme`; a new style is stored in
   `effects.marks.style` and `engineThemeFor` maps it to the nearest engine theme. Add it to `engineThemeFor` if a better
   match than `block` exists.
6. The guard test iterates `MARK_STYLES`, so the new style is checked against every field with no edit.

## Adding a passage theme

`PassageStyle` and `PASSAGE_STYLES` (`types.ts`; `PASSAGE_THEMES` follows by itself), then `passageShape` (`parts.ts`) for how
each highlight kind is drawn in it, its rules in `effects.css`, and `passageReason` for the fields it ignores. The engine's
`passage_theme` knows the four existing ones only; `resolveEffects` falls back to the variant's engine theme.

## Running the guard

```
npx vitest run tests/unit/compose/effects-guard.test.tsx
npx playwright test -c tests/e2e/compose/playwright.compose.config.ts effects-guard.spec.ts
```

The unit file derives its field lists from the defaults objects. A failure message names the field and the style.
