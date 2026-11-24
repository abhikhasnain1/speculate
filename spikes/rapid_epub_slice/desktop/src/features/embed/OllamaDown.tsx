import { useState } from 'react';
import { Button } from '../../ui';
import { useModels } from '../../api/queries';
import type { ModelsOut } from '../../api/types';
import { navigate } from '../../app/router';

/** True when Ollama itself does not answer (as opposed to running without the model installed). */
export function isOllamaDown(models: ModelsOut | undefined): boolean {
  if (!models || models.healthy) return false;
  return models.models.some((m) => m.error?.code === 'ollama_unavailable');
}

/**
 * The one message for Ollama being off, wherever embedding or search needs it (Embed sheet, Settings, Observe).
 * Check again asks the engine afresh and, when Ollama answers, lets the caller carry on (`onUp`).
 */
export function OllamaDown({
  onUp,
  settingsLink = true,
  className,
}: {
  onUp?: () => void;
  /** An "Open Settings, Models" link. Off on the Settings screen itself. */
  settingsLink?: boolean;
  className?: string;
}) {
  const models = useModels();
  const [checking, setChecking] = useState(false);
  const check = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const r = await models.refetch();
      if (r.data && !isOllamaDown(r.data)) onUp?.();
    } finally {
      setChecking(false);
    }
  };
  return (
    <div
      className={`lib-banner lib-banner--danger lib-ollama${className ? ` ${className}` : ''}`}
      role="alert"
      data-testid="ollama-down"
    >
      <p>
        <strong>Ollama isn’t running.</strong> Start the Ollama app, then check again.
      </p>
      <div className="lib-ollama__actions">
        <Button
          size="sm"
          variant="secondary"
          icon="refresh"
          loading={checking}
          onClick={() => void check()}
        >
          Check again
        </Button>
        {settingsLink ? (
          <Button size="sm" variant="ghost" onClick={() => navigate('/settings?section=models')}>
            Open Settings, Models
          </Button>
        ) : null}
      </div>
    </div>
  );
}
