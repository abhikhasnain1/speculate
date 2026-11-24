import type { Chunking, EstimateOut } from '../../api/types';

/** Pure rules of the embed flow (port of godot/speculate/components/sp_embed_plan.gd). */
export interface EmbedPlan {
  subject: 'sources' | 'collection';
  sourceIds: string[];
  collectionId: string;
  target: 'new' | 'existing';
  existingDbId: string;
  title: string;
  model: string;
  mode: 'paragraph' | 'sentences';
  size: number;
  /** Build options (3D). Neither is ever the default, and neither is remembered between embeds. */
  hideNames: boolean;
  clustering: boolean;
}

export interface PlanError {
  step: 0 | 1;
  message: string;
}

export function chunkingLabel(c: Chunking): string {
  return c.mode === 'sentences' ? `${c.size}-sentence windows` : 'Paragraphs';
}

const num = (n: number) => n.toLocaleString('en-US');

/**
 * The review step's estimate, worked out by the engine from the extracted text of each source (never from file
 * size, which counts images and markup). Paragraph passages are exact; sentence windows say "about".
 */
export function describeEstimate(e: EstimateOut): string {
  const passages = `${e.exact ? '' : 'about '}${num(e.passages)} ${e.passages === 1 ? 'passage' : 'passages'}`;
  const from = `${num(e.words)} ${e.words === 1 ? 'word' : 'words'}`;
  const left =
    e.skipped > 0
      ? `, leaving out ${num(e.skipped)} front matter, licence or very short ${e.skipped === 1 ? 'passage' : 'passages'}`
      : '';
  return `${passages} from ${from}${left}`;
}

/** Why Embed is unavailable while Ollama does not answer. */
export const OLLAMA_DOWN = 'Ollama isn’t running. Start the Ollama app, then check again.';

export function validateEmbed(
  plan: EmbedPlan,
  ctx: {
    models: readonly string[];
    /** The models that have a clustering instruction. Leave out while the list is not known yet. */
    clusteringModels?: readonly string[];
    sourceDbIds: readonly string[];
    /** Whether Ollama answers. Leave out while it is not known yet. */
    healthy?: boolean;
  },
): PlanError[] {
  const errs: PlanError[] = [];
  if (ctx.healthy === false)
    errs.push({
      step: 1,
      message: OLLAMA_DOWN,
    });
  if (plan.subject === 'collection') {
    if (!plan.collectionId) errs.push({ step: 0, message: 'Choose a collection to embed.' });
  } else if (plan.sourceIds.length === 0) {
    errs.push({ step: 0, message: 'Choose at least one source text.' });
  }
  if (plan.target === 'existing') {
    if (plan.subject !== 'sources' || ctx.sourceDbIds.length === 0)
      errs.push({ step: 1, message: 'There is no existing database that can take these texts.' });
    else if (!ctx.sourceDbIds.includes(plan.existingDbId))
      errs.push({ step: 1, message: 'Choose the database to add to.' });
  } else {
    if (!plan.title.trim()) errs.push({ step: 1, message: 'Give the new database a name.' });
    if (!plan.model) errs.push({ step: 1, message: 'Choose an embedding model.' });
    else if (!ctx.models.includes(plan.model))
      errs.push({ step: 1, message: `The model “${plan.model}” is not available in Ollama.` });
    if (plan.clustering && ctx.clusteringModels && !ctx.clusteringModels.includes(plan.model))
      errs.push({
        step: 1,
        message: `The model “${plan.model}” has no clustering instruction. Turn that option off or choose another model.`,
      });
    if (plan.mode === 'sentences' && (plan.size < 1 || plan.size > 50))
      errs.push({ step: 1, message: 'Sentence windows must be between 1 and 50 sentences.' });
  }
  return errs;
}
