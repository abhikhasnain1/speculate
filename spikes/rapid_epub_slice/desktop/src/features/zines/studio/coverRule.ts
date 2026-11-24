// The cover layout's decorative rule: a line under the title. The layout's title and subtitle boxes touch (the subtitle
// starts where the title ends), so a rule drawn there would run through the subtitle's first line. The rule sits just
// below the title box, and the subtitle starts a clear gap below the rule, so however many lines the subtitle has (it
// grows downwards from its top edge) the rule stays above it.
import type { Frame, ZineV2 } from '../model';
import { newShapeFrame } from '../model';

/** Distance of the rule below the title box, and of the subtitle below the rule, as a share of the page height. */
export const RULE_BELOW_TITLE = 0.012;
export const SUBTITLE_BELOW_RULE = 0.022;

export function withCoverRule(frames: readonly Frame[], zine: Pick<ZineV2, 'riso'>): Frame[] {
  const title = frames.find((f) => f.name === 'Title') ?? frames[0];
  if (!title) return [...frames];
  const ruleY = title.box.y + title.box.h + RULE_BELOW_TITLE;
  const subtitleTop = ruleY + SUBTITLE_BELOW_RULE;
  const moved = frames.map((f) => {
    if (f.name !== 'Subtitle') return f;
    const bottom = f.box.y + f.box.h;
    // Only a subtitle that starts at or above the clear line moves; one the creator placed lower stays where it is.
    if (f.box.y >= subtitleTop) return f;
    return { ...f, box: { ...f.box, y: subtitleTop, h: Math.max(0.05, bottom - subtitleTop) } };
  });
  const rule = newShapeFrame(
    { x: title.box.x, y: ruleY, w: title.box.w, h: 0 },
    'line',
    zine.riso.enabled && zine.riso.inks[0] ? { ink: zine.riso.inks[0], tint: 100 } : '#111111',
  );
  return [...moved, rule];
}
