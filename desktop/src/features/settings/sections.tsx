import { useState } from 'react';
import { Badge, Button, Dialog, Segmented, StatusBadge, Switch, toast } from '../../ui';
import { TagManagerHost, openTagManager } from '../tags';
import { useModels } from '../../api/queries';
import { OllamaDown, isOllamaDown } from '../embed/OllamaDown';
import { prefsStore, usePrefs, ZOOM_STEPS, nearestZoom } from '../../shell/prefs';
import { navigate } from '../../app/router';
import { NARROW_PX, useNarrow } from '../../shell/Shell';
import { errorMessage } from '../../shell/errors';
import { SoundSliders } from '../../shell/SoundSliders';
import { ShortcutList } from '../../shell/ShortcutSheet';
import { useAppInfo } from './useAppInfo';
import { DataSection } from './DataSection';
import { LicencesDialog } from './LicencesDialog';

export function Appearance() {
  const theme = usePrefs((p) => p.theme);
  const zoom = usePrefs((p) => p.zoom);
  const reduced = usePrefs((p) => p.reducedMotion);
  const collapsed = usePrefs((p) => p.railCollapsed);
  const narrow = useNarrow(NARROW_PX);
  return (
    <div className="sp-settings__stack">
      <div className="sp-settings__field">
        <span className="sp-settings__label" id="s-theme">
          Theme
        </span>
        <Segmented
          label="Theme"
          value={theme}
          onValueChange={(v) => prefsStore.set({ theme: v })}
          options={[
            { value: 'system', label: 'System', icon: 'monitor' },
            { value: 'light', label: 'Light', icon: 'sun' },
            { value: 'night', label: 'Night', icon: 'moon' },
          ]}
        />
      </div>
      <div className="sp-settings__field">
        <span className="sp-settings__label">Interface size</span>
        <Segmented
          label="Interface size"
          value={String(nearestZoom(zoom))}
          onValueChange={(v) => prefsStore.set({ zoom: Number(v) })}
          options={ZOOM_STEPS.map((z) => ({ value: String(z), label: `${Math.round(z * 100)}%` }))}
        />
      </div>
      <div className="sp-settings__field">
        <span className="sp-settings__label">Sidebar</span>
        <Segmented
          label="Sidebar"
          value={collapsed ? 'collapsed' : 'expanded'}
          onValueChange={(v) => prefsStore.set({ railCollapsed: v === 'collapsed' })}
          options={[
            { value: 'expanded', label: 'Expanded', icon: 'panel-left' },
            { value: 'collapsed', label: 'Collapsed', icon: 'panel-right' },
          ]}
        />
        {narrow ? (
          <span className="t-meta" data-testid="sidebar-narrow-note">
            This window is narrow, so the sidebar shows icons only whatever you pick here. Use the
            sidebar button or Ctrl+\ to open it over the page when you need the names.
          </span>
        ) : null}
      </div>
      <Switch
        label="Reduce motion"
        description="Turns off animations and transitions."
        checked={reduced}
        onCheckedChange={(v) => prefsStore.set({ reducedMotion: v })}
      />
    </div>
  );
}

export function Sound() {
  const muted = usePrefs((p) => p.soundMuted);
  const amb = usePrefs((p) => p.ambienceVolume);
  const inter = usePrefs((p) => p.interactionVolume);
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <div className="sp-settings__stack">
      <Switch
        label="Mute all sound"
        description="Sound is off by default."
        checked={muted}
        onCheckedChange={(v) => prefsStore.set({ soundMuted: v })}
      />
      <SoundSliders />
      {muted ? (
        <div className="sp-settings__row" data-testid="sound-muted-hint">
          <p className="t-meta">
            Sound is off, so the volumes are locked. Now {pct(amb)} ambience, {pct(inter)}{' '}
            interaction sounds.
          </p>
          <Button size="sm" onClick={() => prefsStore.set({ soundMuted: false })}>
            Unmute
          </Button>
        </div>
      ) : (
        <p className="t-meta">
          Ambience plays while sound is on, so you hear it change as you drag. Interaction sounds
          play a sample when you let go.
        </p>
      )}
    </div>
  );
}

export function Models() {
  const { data, isPending, isFetching, refetch, error } = useModels();
  const [guide, setGuide] = useState(false);
  const test = async () => {
    const r = await refetch();
    // A failed check leaves the previous answer in `data`, so the error comes first or "reachable" could be a stale yes.
    if (r.error || r.isError)
      toast({
        title: 'Could not check Ollama',
        description: errorMessage(r.error, 'The engine did not answer.'),
        tone: 'danger',
      });
    else if (r.data?.healthy) toast({ title: 'Ollama is reachable', tone: 'success' });
    // Ollama off is shown once, in place, with Check again; no toast repeats it.
    else if (!isOllamaDown(r.data))
      toast({
        title: 'No embedding model is installed',
        description: r.data?.health.message,
        tone: 'warning',
      });
  };
  const down = isOllamaDown(data);
  return (
    <div className="sp-settings__stack">
      <div className="sp-settings__row">
        {isPending ? (
          <Badge>Checking…</Badge>
        ) : data?.healthy ? (
          <StatusBadge tone="success" label="Ollama is running" />
        ) : down ? (
          <StatusBadge tone="danger" label="Ollama isn’t running" />
        ) : (
          <StatusBadge tone="warning" label="No embedding model installed" />
        )}
        <span className="t-meta">{data?.health.endpoint ?? ''}</span>
        <span className="sp-settings__spacer" />
        {down ? null : (
          <Button size="sm" icon="refresh" loading={isFetching} onClick={() => void test()}>
            Test connection
          </Button>
        )}
      </div>
      {error ? <p role="alert">{error.message}</p> : null}
      {down ? <OllamaDown settingsLink={false} /> : null}
      {data && !data.healthy && !down ? <p className="t-14">{data.health.message}</p> : null}
      <table className="sp-settings__table">
        <caption className="sp-sr-only">Embedding models</caption>
        <thead>
          <tr>
            <th scope="col">Model</th>
            <th scope="col">Dimensions</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {(data?.models ?? []).map((m) => (
            <tr key={m.name}>
              <td className="t-mono">{m.name}</td>
              <td>{m.dimension || '—'}</td>
              <td>
                {m.available ? (
                  <StatusBadge tone="success" label="Installed" />
                ) : down ? (
                  <StatusBadge tone="neutral" label="Waiting for Ollama" />
                ) : (
                  <StatusBadge tone="warning" label={m.error?.message ?? 'Not installed'} />
                )}
              </td>
            </tr>
          ))}
          {data && data.models.length === 0 ? (
            <tr>
              <td colSpan={3}>No embedding models found.</td>
            </tr>
          ) : null}
        </tbody>
      </table>
      <div>
        <Button size="sm" variant="secondary" onClick={() => setGuide(true)}>
          How to install Ollama
        </Button>
      </div>
      <Dialog open={guide} onOpenChange={setGuide} title="Install Ollama" size="md">
        <ol className="sp-settings__guide">
          <li>Download Ollama from ollama.com and install it.</li>
          <li>
            Open a terminal and run <code className="t-mono">ollama pull nomic-embed-text</code>.
          </li>
          <li>Leave Ollama running, then choose Test connection here.</li>
        </ol>
      </Dialog>
    </div>
  );
}

export function Data() {
  return <DataSection />;
}

export function Tags() {
  return (
    <div className="sp-settings__stack">
      <p className="t-14">Rename, recolour, merge and delete tags in one place.</p>
      <div>
        <Button variant="primary" icon="tag" onClick={() => openTagManager()}>
          Open tag manager
        </Button>
      </div>
      <TagManagerHost />
    </div>
  );
}

export function Shortcuts() {
  return <ShortcutList />;
}

export function About() {
  const info = useAppInfo();
  const [lic, setLic] = useState(false);
  const [copying, setCopying] = useState(false);
  const copy = async () => {
    if (!window.speculate) {
      toast({ title: 'Diagnostics are only available in the desktop app', tone: 'warning' });
      return;
    }
    if (copying) return;
    setCopying(true);
    try {
      await window.speculate.copyDiagnostics();
      toast({ title: 'Diagnostics copied to the clipboard', tone: 'success' });
    } catch (e) {
      toast({
        title: 'Could not copy the diagnostics',
        description: errorMessage(e),
        tone: 'danger',
      });
    } finally {
      setCopying(false);
    }
  };
  const showLogs = async () => {
    try {
      await window.speculate?.showInFolder(info!.logsFolder);
    } catch (e) {
      toast({
        title: 'Could not open the logs folder',
        description: errorMessage(e),
        tone: 'danger',
      });
    }
  };
  const rows: [string, string][] = info
    ? [
        ['Version', info.version],
        ['Electron', info.electron],
        ['Chromium', info.chrome],
        ['Node', info.node],
        ['Platform', `${info.platform} ${info.arch}`],
        ['Engine', info.engineMode],
      ]
    : [['Version', 'unknown (running in a browser)']];
  return (
    <div className="sp-settings__stack">
      <dl className="sp-settings__facts">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="t-meta">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="sp-settings__row">
        <Button size="sm" onClick={() => setLic(true)}>
          Licences
        </Button>
        <Button
          size="sm"
          icon="external-link"
          disabledReason={info?.logsFolder ? undefined : 'Only available in the desktop app.'}
          onClick={() => void showLogs()}
        >
          Open logs
        </Button>
        <Button size="sm" icon="copy" loading={copying} onClick={() => void copy()}>
          Copy diagnostics
        </Button>
        <Button size="sm" icon="help" onClick={() => navigate('/wiki')}>
          Open the Wiki
        </Button>
      </div>
      <div className="sp-settings__field">
        <span className="sp-settings__label">First-run introduction</span>
        <p className="t-14 sp-settings__note">
          The short tour of how Speculate works, shown the first time you open it.
        </p>
        <div>
          <Button
            size="sm"
            icon="sparkles"
            onClick={() => {
              prefsStore.set({ firstRun: true });
              navigate('/');
            }}
          >
            Show the welcome intro again
          </Button>
        </div>
      </div>
      <LicencesDialog open={lic} onOpenChange={setLic} />
    </div>
  );
}
