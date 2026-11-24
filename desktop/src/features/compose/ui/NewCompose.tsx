import { Button, EmptyState, Skeleton } from '../../../ui';
import { ScreenFrame } from '../../../shell';
import { navigate, useRoute } from '../../../app/router';
import { useGroup, useTexts } from '../../../api/queries';
import { useComposeTabs } from '../session/tabs';

/** `#/compose/new?group_id=…` (from Observe): pick a text, with the paragraph group preselected. */
export function NewCompose() {
  const route = useRoute();
  const groupId = route.query.get('group_id') ?? route.query.get('group') ?? '';
  const texts = useTexts();
  const group = useGroup(groupId || undefined);
  const tabs = useComposeTabs((t) => t.tabs);
  const open = (id: string) =>
    navigate(`/compose/${id}${groupId ? `?group=${encodeURIComponent(groupId)}` : ''}`);
  return (
    <ScreenFrame
      header={{
        title: 'Compose',
        subtitle: group.data
          ? `Choose a text to swap words from “${group.data.name}”`
          : 'Choose a text',
      }}
      studio
      documentName="Compose"
    >
      <div className="cmp-new" data-testid="compose-new">
        {tabs.length > 0 ? (
          <section aria-label="Open tabs" className="cmp-new__sec">
            <h2 className="cmp-fx__h">Apply to an open tab</h2>
            <div className="cmp-new__list">
              {tabs.map((t) => (
                <Button key={t.textId} variant="secondary" onClick={() => open(t.textId)}>
                  {t.title}
                </Button>
              ))}
            </div>
          </section>
        ) : null}
        <section aria-label="Texts" className="cmp-new__sec">
          <h2 className="cmp-fx__h">Texts</h2>
          {texts.isPending ? <Skeleton height={48} /> : null}
          {texts.data && texts.data.length === 0 ? (
            <EmptyState
              compact
              title="No texts yet"
              description="Create a text in Texts first."
              actions={<Button onClick={() => navigate('/texts')}>Go to Texts</Button>}
            />
          ) : null}
          <ul className="cmp-new__list cmp-new__list--col">
            {(texts.data ?? []).map((t) => (
              <li key={t.id}>
                <Button variant="ghost" onClick={() => open(t.id)}>
                  {t.title}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </ScreenFrame>
  );
}
