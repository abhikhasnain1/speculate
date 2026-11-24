import { useEffect, useState } from 'react';
import { Button, Sheet, toast } from '../../ui';
import { useModels, useRebuildDatabase } from '../../api/queries';
import type { BuildOptions, Database } from '../../api/types';
import { BuildOptionsFields } from '../embed/BuildOptionsFields';
import {
  buildOptions,
  describeRebuild,
  formatBytes,
  optionsSummary,
  sameOptions,
} from '../embed/options';
import { plural } from '../library/format';
import { trackJob } from '../library/shell-adapter';
import '../embed/embed-options.css';

export interface RebuildSheetProps {
  /** The database to rebuild; null keeps the sheet closed. */
  database: Database | null;
  onClose: () => void;
}

/**
 * "Rebuild with these options…": hide names and the clustering vectors for a database that already exists. Re-embeds
 * its passages in place (the passages and saved groups are never touched), reusing every vector it can.
 */
export function RebuildSheet({ database, onClose }: RebuildSheetProps) {
  const models = useModels();
  const rebuild = useRebuildDatabase();
  const [value, setValue] = useState<BuildOptions>(buildOptions(database ?? undefined));
  const [error, setError] = useState<string | null>(null);
  const current = buildOptions(database ?? undefined);

  useEffect(() => {
    setValue(buildOptions(database ?? undefined));
    setError(null);
    // a new database (or the same one reopened) starts from how it is built now
  }, [database?.id]);

  if (!database) return null;
  const clusteringAvailable = Boolean(
    models.data?.models.find((m) => m.name === database.model)?.clustering,
  );
  const unchanged = sameOptions(value, current);
  const plan = describeRebuild(database, current, value);

  const submit = async () => {
    setError(null);
    try {
      const out = await rebuild.mutateAsync({ id: database.id, options: value });
      trackJob(out.job.id);
      toast({
        title: 'Rebuilding the database',
        description: 'Progress shows on the database and in Jobs.',
        tone: 'success',
      });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      dirty={!unchanged}
      busy={rebuild.isPending}
      title="Rebuild with these options"
      description={`“${database.title}” · ${plural(database.chunk_count, 'passage')}`}
      width={480}
      footer={
        <div className="lib-sheet__foot">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="refresh"
            data-testid="rebuild-confirm"
            loading={rebuild.isPending}
            disabledReason={
              unchanged
                ? 'Change an option first'
                : value.clustering && !clusteringAvailable
                  ? 'This model has no clustering instruction'
                  : undefined
            }
            onClick={() => void submit()}
          >
            Rebuild
          </Button>
        </div>
      }
    >
      <div className="emb-opt-sheet" data-testid="rebuild-sheet">
        <p className="emb-opt-sheet__current">
          Built with: <strong>{optionsSummary(current)}</strong>
        </p>
        <BuildOptionsFields
          value={value}
          onChange={setValue}
          clusteringAvailable={clusteringAvailable}
          disabled={rebuild.isPending}
        />
        <ul className="emb-opt__list" aria-label="What a rebuild does" data-testid="rebuild-plan">
          {plan.sentences.map((s) => (
            <li key={s}>{s}</li>
          ))}
          {value.clustering ? (
            <li>
              The vectors will take about {formatBytes(plan.vectorBytes)} on disk, twice what the
              search vectors alone take.
            </li>
          ) : null}
        </ul>
        {error ? (
          <p className="lib-error" role="alert" data-testid="rebuild-error">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
