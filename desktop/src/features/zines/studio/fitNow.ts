// Fit text for one frame, as a button on the frame's toolbar and as the answer to a toast: measure on the page, shrink to
// the largest size that fits, or say why not and offer the one way out.
import { toast } from '../../../ui';
import type { Frame, TextLike } from '../model';
import { finishedSize } from '../model';
import { useDoc, useFits } from '../store';
import { act } from './actions';
import { fitPassagesOnPage, fitTextOnPage } from './fitText';

/** The one thing worth trying when a frame's text does not fit at the smallest size, as a toast button (or none). */
function wayOut(f: TextLike, pageW: number): { label: string; onClick: () => void } | undefined {
  if (f.type === 'context') {
    const plan = fitPassagesOnPage(f, pageW);
    if (!plan?.ok) return undefined;
    return {
      label: `Show the first ${plan.count} passages`,
      onClick: () => {
        act.update(
          plan.patch as Partial<Frame>,
          `Show the first ${plan.count} passages`,
          undefined,
          [f.id],
        );
        toast({
          tone: 'success',
          title: `Showing the first ${plan.count} passages at ${Math.round(plan.sizePt * 10) / 10} pt`,
        });
      },
    };
  }
  if (f.type === 'comp_context' && f.align)
    return {
      label: 'Stop lining rows up',
      onClick: () =>
        act.update({ align: false } as Partial<Frame>, 'Stop lining rows up', undefined, [f.id]),
    };
  return undefined;
}

/** What to do about text that does not fit even at the smallest size, in words that name the way out. */
function noRoomAdvice(f: TextLike, pageW: number): string {
  if (f.type === 'context') {
    const plan = fitPassagesOnPage(f, pageW);
    return plan?.ok
      ? `Show only the first ${plan.count} passages (${Math.round(plan.sizePt * 10) / 10} pt), or make the frame bigger.`
      : 'Not even one passage fits: make the frame bigger or give it a bigger page.';
  }
  if (f.type === 'composition')
    return 'This poem is longer than the page can hold at a readable size. Split it with a page break in Compose, then show one part in each frame (the eye button, Poem part), or give the zine a bigger page.';
  if (f.type === 'comp_context' && f.align)
    return 'The rows stand level with the poem, which ends lower than this frame. Stop lining the rows up, or make the frame as tall as the poem.';
  return 'Make the frame bigger, shorten the text, or give it a bigger page.';
}

/** Fit the text of a frame on the open page (the Fit text button). Says what it did, or why it could not. */
export function fitTextNow(f: TextLike): void {
  const zine = useDoc.getState().zine;
  if (!zine) return;
  const pageW = finishedSize(zine).w;
  const plan = fitTextOnPage(f, pageW);
  if (!plan) {
    toast({
      tone: 'warning',
      title: 'Could not measure the text',
      description: 'Show the page this frame is on, then try again.',
    });
  } else if (!plan.ok) {
    toast({
      tone: 'warning',
      title: 'The text does not fit, even this small',
      description: `It overflows even at ${plan.minPt} pt. ${noRoomAdvice(f, pageW)}`,
      action: wayOut(f, pageW),
    });
  } else if (!plan.changed) {
    // measured fresh, it fits: the overflow mark was out of date
    useFits.getState().report(f.id, { size: f.size, overflow: false, auto: f.fit === 'auto' });
    toast({
      tone: 'info',
      title: `The text already fits at ${Math.round(plan.sizePt * 10) / 10} pt`,
    });
  } else {
    act.update(plan.patch as Partial<Frame>, 'Fit text', undefined, [f.id]);
    toast({
      tone: 'success',
      title: `Text fitted at ${Math.round(plan.sizePt * 10) / 10} pt`,
    });
  }
}
