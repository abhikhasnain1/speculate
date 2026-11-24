import { useState } from 'react';
import { Badge, Button, IconButton, Popover, toast, toastUndo } from '../../ui';
import { useQueryClient } from '@tanstack/react-query';
import {
  invalidateEntity,
  useAddProjectItem,
  useProjects,
  useRemoveProjectItem,
} from '../../api/queries';
import { useApi } from '../../api/provider';
import type { ProjectItemKind } from '../../api/types';
import { navigate } from '../../app/router';
import { bulkResults, reportBulkFailures, tally } from '../library/bulk';
import { plural } from '../library/format';

export interface ProjectMembershipProps {
  kind: ProjectItemKind;
  itemId: string;
  /** Used in labels: "Add Salt Atlas to a project". */
  itemTitle?: string;
}

/** The projects an item is attached to (each removable with Undo) and a menu to attach it to another. */
export function ProjectMembership({
  kind,
  itemId,
  itemTitle = 'this item',
}: ProjectMembershipProps) {
  const projects = useProjects();
  const add = useAddProjectItem();
  const remove = useRemoveProjectItem();
  const [open, setOpen] = useState(false);
  const all = projects.data ?? [];
  const attached = all.filter((p) =>
    p.items.some((i) => i.item_kind === kind && i.item_id === itemId),
  );
  const available = all.filter((p) => !attached.includes(p));

  const attach = async (id: string, name: string) => {
    setOpen(false);
    try {
      await add.mutateAsync({ projectId: id, kind, itemId });
      toast({ title: `Added to “${name}”`, tone: 'success' });
    } catch (e) {
      toast({
        title: 'Could not add to the project',
        description: (e as Error).message,
        tone: 'danger',
      });
    }
  };
  const detach = async (id: string, name: string) => {
    try {
      await remove.mutateAsync({ projectId: id, kind, itemId });
      toastUndo(`Removed from “${name}”`, () => add.mutateAsync({ projectId: id, kind, itemId }));
    } catch (e) {
      toast({
        title: 'Could not remove from the project',
        description: (e as Error).message,
        tone: 'danger',
      });
    }
  };

  return (
    <div className="lib-insp__list" data-testid="project-membership">
      <ul className="lib-insp__list" aria-label="Projects this belongs to">
        {attached.map((p) => (
          <li key={p.id} className="lib-insp__item">
            <button
              type="button"
              className="lib-link lib-grow lib-ellipsis"
              onClick={() => navigate(`/projects?focus=${p.id}`)}
            >
              {p.name}
            </button>
            <IconButton
              icon="close"
              size="sm"
              label={`Remove ${itemTitle} from ${p.name}`}
              onClick={() => void detach(p.id, p.name)}
            />
          </li>
        ))}
      </ul>
      {attached.length === 0 ? <p className="t-meta">Not in a project.</p> : null}
      <Popover
        open={open}
        onOpenChange={setOpen}
        label="Add to a project"
        trigger={
          <Button
            size="sm"
            variant="ghost"
            icon="plus"
            disabledReason={
              projects.isSuccess && all.length === 0
                ? 'No projects yet. Create one on the Projects screen.'
                : undefined
            }
          >
            Add to project
          </Button>
        }
      >
        <ul className="lib-insp__list" aria-label="Projects">
          {available.length === 0 ? <li className="t-meta">Already in every project.</li> : null}
          {available.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="lib-insp__item lib-link"
                style={{ textDecoration: 'none', width: '100%' }}
                onClick={() => void attach(p.id, p.name)}
              >
                <span className="lib-grow lib-ellipsis">{p.name}</span>
                <Badge>{p.items.length}</Badge>
              </button>
            </li>
          ))}
        </ul>
      </Popover>
    </div>
  );
}

/** "Add to project" for a multi-selection: attaches every selected item to the chosen project. */
export function BulkProjectMenu({
  kind,
  itemIds,
}: {
  kind: ProjectItemKind;
  itemIds: readonly string[];
}) {
  const projects = useProjects();
  const api = useApi();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const all = projects.data ?? [];
  /** One request for the whole selection. Items already in the project are fine; Retry sends only the failed ones. */
  const attach = async (id: string, name: string, ids: readonly string[] = itemIds) => {
    setOpen(false);
    setBusy(true);
    const requested = ids.map((itemId) => ({ kind, id: itemId }));
    const results = bulkResults(await api.addProjectItems(id, requested), requested);
    await invalidateEntity(qc, 'project');
    setBusy(false);
    const t = tally(results);
    if (t.failed.length === 0)
      toast({
        title:
          t.already === t.done
            ? `Already in “${name}”`
            : `Added ${plural(t.done - t.already, 'item')} to “${name}”`,
        description:
          t.already > 0 && t.already < t.done ? `${t.already} were already in it.` : undefined,
        tone: t.already === t.done ? 'neutral' : 'success',
      });
    else
      reportBulkFailures({
        tally: t,
        past: 'added',
        verb: 'add',
        where: `to “${name}”`,
        retry: (failed) =>
          attach(
            id,
            name,
            failed.map((f) => f.id),
          ),
      });
  };
  return (
    <div className="lib-insp__list" data-testid="bulk-project-membership">
      <Popover
        open={open}
        onOpenChange={setOpen}
        label="Add all to a project"
        trigger={
          <Button
            size="sm"
            variant="secondary"
            icon="plus"
            loading={busy}
            disabledReason={
              projects.isSuccess && all.length === 0
                ? 'No projects yet. Create one on the Projects screen.'
                : undefined
            }
          >
            Add all to project
          </Button>
        }
      >
        <ul className="lib-insp__list" aria-label="Projects">
          {all.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="lib-insp__item lib-link"
                style={{ textDecoration: 'none', width: '100%' }}
                onClick={() => void attach(p.id, p.name)}
              >
                <span className="lib-grow lib-ellipsis">{p.name}</span>
                <Badge>{p.items.length}</Badge>
              </button>
            </li>
          ))}
        </ul>
      </Popover>
    </div>
  );
}
