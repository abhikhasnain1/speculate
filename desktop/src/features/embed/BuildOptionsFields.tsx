import { Switch } from '../../ui';
import type { BuildOptions } from '../../api/types';
import './embed-options.css';

export interface BuildOptionsFieldsProps {
  value: BuildOptions;
  onChange: (next: BuildOptions) => void;
  /** Whether the model has a clustering instruction. */
  clusteringAvailable: boolean;
  disabled?: boolean;
}

/**
 * The two choices made when a database is built. Neither is ever the default; the words say what each one does and
 * what it costs, so nobody turns on either without knowing.
 */
export function BuildOptionsFields({
  value,
  onChange,
  clusteringAvailable,
  disabled,
}: BuildOptionsFieldsProps) {
  return (
    <fieldset className="emb-opt" data-testid="build-options">
      <legend className="emb-opt__legend">Build options</legend>
      <div className="emb-opt__row">
        <Switch
          label="Hide names"
          checked={value.hide_names}
          disabled={disabled}
          onCheckedChange={(hide_names) => onChange({ ...value, hide_names })}
          description="Before embedding, names of people, places and groups are replaced with neutral words (someone, a place), so books group by theme rather than by who and where. Off by default: people and places can be themes too. Passages are always shown as written."
        />
      </div>
      <div className="emb-opt__row">
        <Switch
          label="Also embed for clustering"
          checked={value.clustering && clusteringAvailable}
          disabled={disabled || !clusteringAvailable}
          onCheckedChange={(clustering) => onChange({ ...value, clustering })}
          description={
            clusteringAvailable
              ? 'Embeds every passage a second time with the model’s clustering instruction. The map and its regions are arranged from these vectors; searches keep using the normal ones. Takes about twice as long and twice the disk space.'
              : 'This model has no clustering instruction.'
          }
        />
      </div>
    </fieldset>
  );
}
