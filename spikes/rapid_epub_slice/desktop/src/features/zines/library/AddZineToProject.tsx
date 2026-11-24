// "Add to project…" in a zine's menu: pick the project the zine joins. The detail panel has the same through the shared
// ProjectMembership control; this is the quick route from the right-click menu.
import { useState } from 'react';
import { Badge, Button, Dialog, toast } from '../../../ui';
import { useAddProjectItem, useProjects } from '../../../api/queries';
import type { ZineV2 } from '../model';

export function AddZineToProject({ zine, onClose }: { zine: ZineV2 | null; onClose: () => void }) {
  const projects = useProjects();
  const add = useAddProjectItem();
  const [busy, setBusy] = useState(false);
  const all = (projects.data ?? []).filter((p) => !p.deleted_at);

  const attach = async (id: string, name: string) => {
    if (!zine || busy) return;
    setBusy(true);
    try {
      await add.mutateAsync({ projectId: id, kind: 'zine', itemId: zine.id });
      toast({ title: `Added to “${name}”`, tone: 'success' });
      onClose();
    } catch (e) {
      toast({
        title: 'Could not add to the project',
        description: (e as Error).message,
        tone: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={zine !== null}
      onOpenChange={(o) => !o && onClose()}
      busy={busy}
      size="sm"
      title="Add to a project"
      description={zine ? `Choose the project “${zine.title}” joins.` : undefined}
      footer={
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      <ul
        className="studio-pick"
        data-testid="add-zine-to-project"
        style={{ listStyle: 'none', padding: 0, margin: 0 }}
      >
        {all.length === 0 ? (
          <li className="studio-hint">No projects yet. Create one on the Projects screen.</li>
        ) : null}
        {all.map((p) => {
          const already = Boolean(
            zine && p.items.some((i) => i.item_kind === 'zine' && i.item_id === zine.id),
          );
          return (
            <li key={p.id}>
              <button
                type="button"
                disabled={busy || already}
                onClick={() => void attach(p.id, p.name)}
              >
                <strong>{p.name}</strong>{' '}
                {already ? <small>· already in it</small> : <Badge>{p.items.length}</Badge>}
              </button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
