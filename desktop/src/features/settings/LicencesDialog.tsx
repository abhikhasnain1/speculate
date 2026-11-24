import { useMemo, useState } from 'react';
import { useApi } from '../../api/provider';
import { Button, Dialog, SearchField, SkeletonList } from '../../ui';
import { errorMessage } from '../../shell/errors';
import { LICENCES } from './licences';
import { dataEndpoints, useNotices, type NoticeComponent } from './dataApi';

/**
 * The licence list. A packaged build shows every component from `resources/notices.json` (served by the engine at
 * /v2/notices, which sits beside it) with its full text on demand; a source run falls back to the built-in list.
 */
export function LicencesDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const notices = useNotices();
  const api = useApi();
  const [filter, setFilter] = useState('');
  const [shown, setShown] = useState<{ name: string; text: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const full = notices.data?.available ? notices.data : null;
  const rows = useMemo(() => {
    const all = full?.components ?? [];
    const q = filter.trim().toLowerCase();
    return q ? all.filter((c) => `${c.name} ${c.license}`.toLowerCase().includes(q)) : all;
  }, [full, filter]);

  const show = async (c: NoticeComponent) => {
    if (!c.text_id) return;
    setFailed(false);
    try {
      const r = await dataEndpoints(api).noticeText(c.text_id);
      setShown({ name: c.name, text: r.text });
    } catch {
      setFailed(true);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setShown(null);
      }}
      title={shown ? shown.name : 'Licences'}
      size="lg"
    >
      {shown ? (
        <div className="sp-settings__stack">
          <pre className="sp-settings__licence-text" tabIndex={0}>
            {shown.text}
          </pre>
          <div>
            <Button size="sm" onClick={() => setShown(null)}>
              Back to the list
            </Button>
          </div>
        </div>
      ) : full ? (
        <div className="sp-settings__stack">
          <p className="t-meta">
            {full.components.length} components in build {full.build_id ?? 'unknown'}.
          </p>
          <SearchField
            label="Filter licences"
            placeholder="Filter by name or licence"
            value={filter}
            onValueChange={setFilter}
            size="sm"
          />
          {failed ? <p role="alert">The licence text could not be loaded.</p> : null}
          <ul className="sp-settings__lic" data-testid="licence-list" tabIndex={0}>
            {rows.map((c) => (
              <li key={`${c.ecosystem}:${c.name}:${c.version}`}>
                <strong>
                  {c.name}
                  {c.version ? ` ${c.version}` : ''}
                </strong>
                <span className="t-meta">{c.license}</span>
                {c.text_id ? (
                  <Button size="sm" variant="ghost" onClick={() => void show(c)}>
                    Read the licence
                  </Button>
                ) : (
                  <span />
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : notices.isPending ? (
        <SkeletonList rows={5} label="Loading the licence list" />
      ) : (
        <div className="sp-settings__stack">
          {notices.isError ? (
            <div className="sp-settings__row" role="alert" data-testid="licences-error">
              <p className="t-14">
                The full licence list could not be loaded ({errorMessage(notices.error)}). The main
                components are listed below.
              </p>
              <Button
                size="sm"
                icon="refresh"
                loading={notices.isFetching}
                onClick={() => void notices.refetch()}
              >
                Retry
              </Button>
            </div>
          ) : null}
          <ul className="sp-settings__lic">
            {LICENCES.map((l) => (
              <li key={l.name}>
                <strong>{l.name}</strong>
                <span className="t-meta">{l.licence}</span>
                <span>{l.note}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
