import { useId } from 'react';
import { Button, IconButton, Switch, Tooltip } from '../../../ui';
import { useWordLanguage } from '../api';
import type { WordQuery } from '../api';
import type { SteerIn } from '../deps';
import { formChips, madeNote } from '../lib/language';
import { CandidateList } from './CandidateList';

export interface LanguageSectionProps {
  /** The word the panel is about; null while the panel is not showing it. */
  query: WordQuery | null;
  /** The language tools are open (the chevron). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  keepForm: boolean;
  onKeepForm: (on: boolean) => void;
  /** "Show every form of this lemma in the passages" is on. */
  lemmaPinned: boolean;
  onLemma: (pin: { pos: string; lemma: string } | null) => void;
  /** Switch the word to one of its forms (a swap through the usual path). */
  onForm: (form: string) => void;
  /** Choose a word of the ranked list (the swap a click on it would make). */
  onPick: (form: string) => void;
  /** Focus goes back to the sheet after the list closes. */
  onListClosed: (e: Event) => void;
  /** Steering is on: the candidate list is ranked toward the theme. */
  steer?: { input: SteerIn; name: string; onOff: () => void } | null;
}

/**
 * The language part of the word panel. A line under the candidate strip says what the word is ("verb · past tense ·
 * lemma see"); a chevron opens the rest: the word's role, every one of its forms (the ones the passages lack are
 * lighter and say so), "Keep the form" and the ranked candidate list. It all stays shut until asked for.
 */
export function LanguageSection({
  query,
  open,
  onOpenChange,
  keepForm,
  onKeepForm,
  lemmaPinned,
  onLemma,
  onForm,
  onPick,
  onListClosed,
  steer,
}: LanguageSectionProps) {
  const q = useWordLanguage(query);
  const data = q.data;
  const moreId = useId();
  const note = data ? madeNote(data) : null;
  const chips = data ? formChips(data.forms) : [];
  const hasGroup = Boolean(query?.groupId);
  const lemma = data?.lemma ?? null;
  return (
    <div className="cmp-lang" data-testid="compose-language" data-open={open || undefined}>
      <div className="cmp-lang__line">
        <p className="cmp-lang__text" data-testid="compose-language-line" aria-live="polite">
          {q.isError ? (
            <span className="cmp-lang__quiet">No language details for this word.</span>
          ) : !data ? (
            <span className="cmp-lang__quiet" aria-busy="true">
              Reading the word…
            </span>
          ) : (
            <>
              {data.pos_name}
              {data.detail ? ` · ${data.detail}` : ''}
              {lemma ? (
                <>
                  {' · lemma '}
                  <Tooltip
                    content={
                      lemmaPinned
                        ? 'Stop showing forms of this word in the passages'
                        : 'Show every form of this word in the passages'
                    }
                  >
                    <button
                      type="button"
                      className="cmp-lang__lemma"
                      aria-pressed={lemmaPinned}
                      data-testid="compose-language-lemma"
                      onClick={() => onLemma(lemmaPinned ? null : { pos: data.pos, lemma })}
                    >
                      {lemma}
                    </button>
                  </Tooltip>
                </>
              ) : null}
              {data.generated ? (
                <span className="cmp-lang__made"> {'·'} not in your sources</span>
              ) : null}
            </>
          )}
        </p>
        <IconButton
          icon={open ? 'chevron-up' : 'chevron-down'}
          size="sm"
          label={open ? 'Hide language tools' : 'Language tools'}
          aria-expanded={open}
          aria-controls={moreId}
          data-testid="compose-language-toggle"
          onClick={() => onOpenChange(!open)}
        />
      </div>
      <div className="cmp-lang__more" id={moreId} inert={!open || undefined}>
        <div className="cmp-lang__inner">
          {data ? (
            <>
              {data.role ? (
                <p className="cmp-lang__role" data-testid="compose-language-role">
                  <span className="cmp-lang__cap">Role</span> {data.role.text}
                </p>
              ) : null}
              {note ? <p className="cmp-lang__note">{note}</p> : null}
              {lemmaPinned && data.lemma_forms.length ? (
                <p className="cmp-lang__note" data-testid="compose-language-lemma-forms">
                  <span className="cmp-lang__cap">In the passages</span>{' '}
                  {data.lemma_forms.map((f) => `${f.form} ×${f.count}`).join(', ')}
                </p>
              ) : lemmaPinned ? (
                <p className="cmp-lang__note">No form of “{lemma}” in the passages.</p>
              ) : null}
              {chips.length ? (
                <div
                  className="cmp-forms"
                  role="group"
                  aria-label="Other forms"
                  data-testid="compose-forms"
                >
                  <span className="cmp-lang__cap">Other forms</span>
                  <ul className="cmp-forms__list">
                    {chips.map((c) => {
                      const missing = c.inSources === false;
                      return (
                        <li key={c.form}>
                          <Tooltip content={c.description}>
                            <button
                              type="button"
                              className="cmp-form"
                              data-in-sources={
                                missing ? 'false' : c.inSources === true ? 'true' : undefined
                              }
                              data-rules={c.byRules || undefined}
                              data-current={c.current || undefined}
                              aria-current={c.current || undefined}
                              aria-label={`${c.form}: ${c.description}`}
                              disabled={c.current}
                              onClick={() => onForm(c.form)}
                            >
                              {c.form}
                            </button>
                          </Tooltip>
                        </li>
                      );
                    })}
                  </ul>
                  {chips.some((c) => c.inSources === false) ? (
                    <p className="cmp-forms__key">
                      Lighter forms are not in your sources: they are made from the word.
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="cmp-lang__note">This kind of word has no other forms.</p>
              )}
            </>
          ) : null}
          <div className="cmp-lang__foot">
            <Switch
              className="cmp-lang__keep"
              checked={keepForm}
              onCheckedChange={onKeepForm}
              label="Keep the form"
              description="Swaps use the tense and number of this word"
            />
            <CandidateList
              query={
                hasGroup ? { ...(query as WordQuery), groupId: query!.groupId as string } : null
              }
              disabledReason={hasGroup ? undefined : 'Choose a paragraph group first'}
              trigger={
                <Button size="sm" variant="secondary" data-testid="compose-candidates-open">
                  All candidates…
                </Button>
              }
              onPick={onPick}
              onCloseAutoFocus={onListClosed}
              steer={steer}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
