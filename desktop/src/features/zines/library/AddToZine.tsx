// "Add to zine…" from Compose lands on #/zines?addVariant=<id>: pick a zine (or start a new one), the composition goes
// on a new page (reader zines) or the first empty page (fixed-size booklets), then the studio opens.
import { useState } from 'react';
import { Button, Dialog, toast } from '../../../ui';
import { navigate, useRoute } from '../../../app/router';
import { unwrap, useApi } from '../../compose/deps';
import { useZineEndpoints, useZineList } from '../api';
import { isEmptyPage, plainSize } from '../model';
import { NewZineDialog } from './NewZineDialog';

export function AddToZine() {
  const route = useRoute();
  const variant = route.query.get('addVariant');
  const list = useZineList();
  const ep = useZineEndpoints();
  const api = useApi();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!variant) return null;
  const close = () => navigate('/zines');

  const add = async (zineId: string) => {
    setBusy(true);
    try {
      const got = await ep.get(zineId);
      if (!got.ok) throw new Error(got.error.message);
      const z = got.data.zine;
      const fixed = z.format !== 'reader';
      const pagesNow = z.pages ?? [];
      // Booklets: the first empty page. Reader zines: the trailing page when it is still empty, otherwise a new page.
      const lastEmpty =
        pagesNow.length > 0 && isEmptyPage(pagesNow[pagesNow.length - 1]!)
          ? pagesNow.length - 1
          : -1;
      const empty = fixed ? pagesNow.findIndex(isEmptyPage) : lastEmpty;
      if (fixed && empty < 0) {
        toast({
          tone: 'warning',
          title: 'No empty page left',
          description:
            'Every page of that booklet is in use. Clear a page first, or pick another zine.',
        });
        return;
      }
      // Pin the page to the version being added: the frame keeps showing it when the poem changes later.
      const revision = unwrap(await api.getVariant(variant)).variant.revision;
      const r = await ep.addPage(zineId, {
        expected_revision: z.revision,
        layout: 'composition',
        ...(fixed || empty >= 0 ? { index: empty, replace: true } : {}),
        params: { variant_id: variant, revision },
      });
      if (!r.ok) throw new Error(r.error.message);
      navigate(`/zines/${zineId}`);
    } catch (e) {
      toast({
        tone: 'danger',
        title: 'Could not add the composition',
        description: (e as Error).message,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog
        open={!creating}
        onOpenChange={(o) => !o && close()}
        busy={busy}
        title="Add to a zine"
        description="Choose the zine this composition goes into."
        footer={
          <>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button variant="accent" icon="plus" onClick={() => setCreating(true)}>
              New zine
            </Button>
          </>
        }
      >
        <ul
          className="studio-pick"
          data-testid="add-to-zine"
          style={{ listStyle: 'none', padding: 0, margin: 0 }}
        >
          {(list.data ?? []).length === 0 ? (
            <li className="studio-hint">No zines yet. Start a new one.</li>
          ) : null}
          {(list.data ?? []).map((z) => (
            <li key={z.id}>
              <button type="button" disabled={busy} onClick={() => void add(z.id)}>
                <strong>{z.title}</strong> <small>· {plainSize(z)}</small>
              </button>
            </li>
          ))}
        </ul>
      </Dialog>
      <NewZineDialog open={creating} onOpenChange={setCreating} onCreated={(id) => void add(id)} />
    </>
  );
}
