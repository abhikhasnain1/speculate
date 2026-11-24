import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, toast } from '../../ui';
import { useApi } from '../../api/provider';
import { ApiError } from '../../api';
import { resetAfterRestore } from '../../shell';
import { useAppInfo } from './useAppInfo';
import { dataEndpoints, formatBytes, useDataInfo, type RestoreSummary } from './dataApi';

function stamp(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Settings -> Data: the data folder, backup to .zip, restore from .zip (with confirmation). */
export function DataSection() {
  const api = useApi();
  const qc = useQueryClient();
  const info = useAppInfo();
  const data = useDataInfo();
  const [busy, setBusy] = useState<'backup' | 'restore' | null>(null);
  const [pending, setPending] = useState<RestoreSummary | null>(null);
  /** The zip is being written (after the save dialog is answered): the button says so for the few seconds it takes. */
  const [writing, setWriting] = useState(false);
  const desktop = Boolean(window.speculate);
  const unavailable = desktop ? undefined : 'Only available in the desktop app.';
  const ep = dataEndpoints(api);
  const message = (e: unknown) =>
    e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong.';

  const backup = async () => {
    if (busy) return;
    setBusy('backup');
    try {
      const target = await window.speculate?.saveFile({
        title: 'Back up your library',
        defaultPath: `speculate-backup-${stamp()}.zip`,
        filters: [{ name: 'Zip archive', extensions: ['zip'] }],
      });
      if (!target) return;
      // The save dialog has already asked about replacing an existing file.
      setWriting(true);
      const r = await ep.backup(target, true);
      toast({
        title: 'Backup saved',
        description: `${formatBytes(r.size_bytes)}, ${r.file_count} files. Source files imported from your own folders stay where they are and are not in the backup.`,
        tone: 'success',
      });
    } catch (e) {
      toast({ title: 'Backup failed', description: message(e), tone: 'danger' });
    } finally {
      setWriting(false);
      setBusy(null);
    }
  };

  const chooseRestore = async () => {
    if (busy) return;
    setBusy('restore');
    try {
      const files = await window.speculate?.openFiles({
        title: 'Choose a backup to restore',
        filters: [{ name: 'Zip archive', extensions: ['zip'] }],
      });
      const file = files?.[0];
      if (!file) return;
      setPending(await ep.inspectBackup(file));
    } catch (e) {
      toast({ title: 'That backup cannot be restored', description: message(e), tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    if (!pending) return;
    const file = pending.backup_path;
    setBusy('restore');
    try {
      const r = await ep.restore(file);
      setPending(null);
      // Everything cached and remembered belonged to the old library: drop it and start again at Welcome.
      await qc.cancelQueries();
      qc.clear();
      resetAfterRestore();
      toast({
        title: 'Library restored',
        description: r.previous_path
          ? `Your previous library was kept in ${r.previous_path}.`
          : undefined,
        tone: 'success',
      });
    } catch (e) {
      setPending(null);
      toast({ title: 'Restore failed', description: message(e), tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="sp-settings__stack">
      <div className="sp-settings__field">
        <span className="sp-settings__label">Library data folder</span>
        <code className="t-mono sp-settings__path" data-testid="data-folder">
          {data.data?.path ?? (data.isPending ? 'Looking…' : '—')}
        </code>
        {data.data ? (
          <span className="t-meta">
            {formatBytes(data.data.size_bytes)} in {data.data.file_count} files. Schema version{' '}
            {data.data.schema_version}.
          </span>
        ) : null}
        <Button
          size="sm"
          icon="external-link"
          disabledReason={unavailable ?? (data.data ? undefined : 'The engine is not connected.')}
          onClick={() => void window.speculate?.showInFolder(data.data!.path)}
        >
          Show in Explorer
        </Button>
      </div>
      <div className="sp-settings__field">
        <span className="sp-settings__label">Back up and restore</span>
        <p className="t-14 sp-settings__note">
          A backup is one .zip of everything Speculate stores: texts, variants, zines, groups,
          vectors and trash. Source files you imported from your own folders are referenced in place
          and are not included. Books that were copied into the data folder, such as the sample's,
          are.
        </p>
        <div className="sp-settings__row">
          <Button
            size="sm"
            icon="download"
            loading={busy === 'backup'}
            disabledReason={unavailable ?? (data.data ? undefined : 'The engine is not connected.')}
            onClick={() => void backup()}
          >
            {writing ? 'Backing up…' : 'Back up to .zip'}
          </Button>
          <Button
            size="sm"
            icon="upload"
            loading={busy === 'restore' && !pending}
            disabledReason={unavailable ?? (data.data ? undefined : 'The engine is not connected.')}
            onClick={() => void chooseRestore()}
          >
            Restore from .zip
          </Button>
        </div>
      </div>
      <div className="sp-settings__field">
        <span className="sp-settings__label">Logs folder</span>
        <code className="t-mono sp-settings__path">{info?.logsFolder ?? '—'}</code>
        <Button
          size="sm"
          icon="external-link"
          disabledReason={info?.logsFolder ? undefined : 'Only available in the desktop app.'}
          onClick={() => void window.speculate?.showInFolder(info!.logsFolder)}
        >
          Show in Explorer
        </Button>
      </div>
      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && busy !== 'restore') setPending(null);
        }}
        busy={busy === 'restore'}
        title="Restore this backup?"
        size="sm"
        description="Restoring replaces your current library with the contents of the backup."
        footer={
          <>
            <Button variant="ghost" disabled={busy === 'restore'} onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={busy === 'restore'} onClick={() => void restore()}>
              Replace my library
            </Button>
          </>
        }
      >
        {pending ? (
          <div className="sp-settings__stack">
            <dl className="sp-settings__facts">
              <div>
                <dt className="t-meta">Made</dt>
                <dd>
                  {pending.created_at ? new Date(pending.created_at).toLocaleString() : 'unknown'}
                </dd>
              </div>
              <div>
                <dt className="t-meta">Size</dt>
                <dd>
                  {formatBytes(pending.total_bytes)}, {pending.file_count} files
                </dd>
              </div>
            </dl>
            <p className="t-14">
              Your current library is not deleted: it is moved next to the data folder with
              &ldquo;before-restore&rdquo; in its name, so you can bring it back.
              {pending.needs_migration
                ? ' This backup is older and will be upgraded as it opens.'
                : ''}
            </p>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
