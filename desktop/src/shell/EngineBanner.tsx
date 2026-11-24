import { useEffect, useState } from 'react';
import { Button, Icon, toast } from '../ui';
import { errorMessage } from './errors';
import type { EngineStatus } from '../lib/platform';

export function useEngineStatus(): EngineStatus | null {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  useEffect(() => {
    const platform = window.speculate;
    if (!platform) return undefined;
    void platform.engineStatus().then(setStatus);
    return platform.onEngineStatus(setStatus);
  }, []);
  return status;
}

const STARTING: ReadonlySet<EngineStatus['phase']> = new Set([
  'verifying',
  'waiting',
  'checking',
  'initializing',
]);

/** True while the engine is coming up (first start or after a restart). */
export function isEngineStarting(s: EngineStatus | null): boolean {
  return s !== null && (s.phase === 'restarting' || STARTING.has(s.phase));
}

export function isEngineLost(s: EngineStatus | null): boolean {
  return s !== null && (s.phase === 'failed' || s.phase === 'stopped');
}

/** Shown across the top when the engine is lost. Restart engine asks the main process to start it again. */
export function EngineBanner({ status }: { status: EngineStatus | null }) {
  const [busy, setBusy] = useState(false);
  if (!status) return null;
  const lost = isEngineLost(status);
  const restarting = isEngineStarting(status) || busy;
  if (!lost && !restarting) return null;
  const restart = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await window.speculate?.restartEngine();
    } catch (e) {
      toast({
        title: 'Could not restart the engine',
        description: errorMessage(e),
        tone: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="sp-engine-banner"
      role="alert"
      data-testid="engine-banner"
      data-phase={status.phase}
    >
      <Icon name="warning" size={18} />
      <span className="sp-engine-banner__text">
        {restarting
          ? status.phase === 'restarting' || busy
            ? 'Restarting the engine…'
            : 'Starting the engine…'
          : `The engine is not running. ${status.message || 'Your library is safe, but nothing can load until it restarts.'}`}
      </span>
      <Button size="sm" variant="secondary" loading={restarting} onClick={() => void restart()}>
        {restarting ? 'Starting…' : 'Restart engine'}
      </Button>
    </div>
  );
}

/** Live engine status as data attributes (used by tests and diagnostics); visually hidden by the shell. */
export function EngineStatusBadge() {
  const status = useEngineStatus();
  if (!status) return null;
  return (
    <p data-testid="engine-status" data-phase={status.phase} data-mode={status.mode}>
      Engine: {status.mode} / {status.phase}
    </p>
  );
}
