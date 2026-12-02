/**
 * Organization › Vendor snapshots (Glasshouse): the snapshots of the vendor's
 * code this organization published into companies' repositories, newest
 * first, and "Publish a snapshot" — what `scripts/glasshouse/publish-snapshot`
 * does, from the portal (docs/glasshouse/learn-demo.md, "Vendor snapshot").
 *
 * The vendor's organization holds the source connection; the company's
 * organization holds the installation Git's. The caller picks both, each in
 * its own tenant, and the run is filed under this organization, so the list
 * below is what it published.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { apiRegistry } from '@gears-frontx/react';
import {
  Badge,
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gears-frontx/ui-kit';
import {
  agoText,
  useHostChrome,
  useOrganization,
  usePollWhileVisible,
  type Tenant,
} from '@constructor-studio/mfe-shared';
import { SNAPSHOTS_PAGE_SIZE, VendorCodeApiService } from '../../api/VendorCodeApiService';
import type { VendorSnapshot } from '../../api/types';
import {
  PLATFORM_ROOT_TENANT_ID,
  isSettled,
  newestFirst,
  organizationChoices,
  shortCommit,
  statusVariant,
} from '../../model/snapshots';
import { useVendorSnapshotsTranslations } from '../../i18n';
import { PublishSnapshotDialog } from './PublishSnapshotDialog';
import { errText, type Text } from './text';
import styles from './VendorSnapshotsScreen.module.css';

/** How often the list is read again while a snapshot is still being published. */
const LIST_POLL_MS = 5000;

export const VendorSnapshotsScreen: React.FC = () => {
  const { org, loading: orgLoading } = useOrganization();
  const { containerRef, dataTheme } = useHostChrome();
  const { t, loading } = useVendorSnapshotsTranslations();
  return (
    <div ref={containerRef} className={styles.screen} data-theme={dataTheme} data-vendor-snapshots>
      {loading || orgLoading ? (
        <Skeleton className={styles.skeleton} />
      ) : !org ? (
        <p className={styles.muted}>{t('no_org')}</p>
      ) : (
        // Keyed by the organization: another organization is another read, from nothing.
        <OrgSnapshots key={org.id} org={org} t={t} container={containerRef} />
      )}
    </div>
  );
};

VendorSnapshotsScreen.displayName = 'VendorSnapshotsScreen';

/**
 * Who the caller is, and the organizations they may publish into: every
 * organization for the platform administrator, else the ones they are a
 * member of — the shell's own rule for its switcher.
 */
function useOrganizations(api: VendorCodeApiService): { me: string | null; orgs: Tenant[] | null } {
  const [state, setState] = useState<{ me: string | null; orgs: Tenant[] | null }>({ me: null, orgs: null });
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const me = await api.me.fetch();
        const home = me?.subject_tenant_id;
        let tenants: (Tenant | null)[];
        if (home === PLATFORM_ROOT_TENANT_ID) {
          tenants = (await api.organizations({ tenantId: home }).fetch())?.items ?? [];
        } else {
          const memberships = (await api.memberships.fetch())?.items ?? [];
          tenants = await Promise.all(
            memberships.map((m) =>
              api
                .tenant({ tenantId: m.org_id })
                .fetch()
                .catch(() => null)
            )
          );
        }
        if (live) setState({ me: me?.subject_id ?? null, orgs: organizationChoices(tenants) });
      } catch {
        // No list of organizations: the dialog says so; the list still shows ids.
        if (live) setState((s) => ({ ...s, orgs: [] }));
      }
    })();
    return () => {
      live = false;
    };
  }, [api]);
  return state;
}

function OrgSnapshots({
  org,
  t,
  container,
}: {
  org: { id: string; name: string };
  t: Text;
  /** Where the dialog portals: inside this screen's themed shadow root. */
  container: React.RefObject<HTMLDivElement | null>;
}) {
  const api = apiRegistry.getService(VendorCodeApiService);
  const { me, orgs } = useOrganizations(api);
  const [items, setItems] = useState<VendorSnapshot[] | null>(null);
  const [total, setTotal] = useState(0);
  /** The page on screen, from 0: the server answers SNAPSHOTS_PAGE_SIZE at a time. */
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(() => {
    api
      .snapshots({ tenantId: org.id, offset: page * SNAPSHOTS_PAGE_SIZE, limit: SNAPSHOTS_PAGE_SIZE })
      .fetch({ staleTime: 0 })
      .then((list) => {
        const rows = list?.items ?? [];
        const all = list?.total ?? rows.length;
        // A page past the end (snapshots went away): the last one that has any.
        if (rows.length === 0 && page > 0 && all > 0) {
          setPage(Math.max(0, Math.ceil(all / SNAPSHOTS_PAGE_SIZE) - 1));
          return;
        }
        setItems(newestFirst(rows));
        setTotal(all);
        setError(null);
      })
      .catch((e: unknown) => setError(errText(e)));
  }, [api, org.id, page]);
  const pages = Math.max(1, Math.ceil(total / SNAPSHOTS_PAGE_SIZE));
  const from = page * SNAPSHOTS_PAGE_SIZE;

  useEffect(load, [load]);
  usePollWhileVisible(load, LIST_POLL_MS, !!items?.some((s) => !isSettled(s.status)));

  const orgName = (id: string, company?: string | null) =>
    orgs?.find((o) => o.id === id)?.name ?? company ?? id.slice(0, 8);

  return (
    <>
      <header className={styles.header}>
        <h1 className={styles.title}>{t('title')}</h1>
        <Button className={styles.headerAction} onClick={() => setOpen(true)} data-snapshot-publish>
          {t('publish')}
        </Button>
      </header>
      <p className={styles.about}>{t('about', { org: org.name })}</p>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {items === null && !error ? (
        <Skeleton className={styles.skeleton} />
      ) : items && items.length === 0 ? (
        <Empty data-snapshots-empty>
          <EmptyHeader>
            <EmptyTitle>{t('empty_title')}</EmptyTitle>
            <EmptyDescription>{t('empty_hint')}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : items ? (
        <Table data-snapshots>
          <TableHeader>
            <TableRow>
              <TableHead>{t('col_when')}</TableHead>
              <TableHead>{t('col_source')}</TableHead>
              <TableHead>{t('col_target')}</TableHead>
              <TableHead>{t('col_commit')}</TableHead>
              <TableHead>{t('col_by')}</TableHead>
              <TableHead>{t('col_status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((s) => (
              <TableRow key={s.run_id} data-snapshot={s.run_id}>
                <TableCell title={new Date(s.created_at).toLocaleString()}>
                  {t('ago', { ago: agoText(s.created_at) ?? s.created_at })}
                </TableCell>
                <TableCell>
                  <code className={styles.code}>
                    {s.source_repository}@{s.git_ref}
                  </code>
                </TableCell>
                <TableCell>
                  {orgName(s.target_tenant, s.company)} / <code className={styles.code}>{s.target_repository}</code>
                </TableCell>
                <TableCell>
                  {s.commit ? (
                    <code className={styles.code} title={s.commit}>
                      {shortCommit(s.commit)}
                      {s.branch ? ` (${s.branch})` : ''}
                    </code>
                  ) : (
                    <span className={styles.muted}>—</span>
                  )}
                </TableCell>
                <TableCell>{s.requested_by === me ? t('you') : s.requested_by.slice(0, 8)}</TableCell>
                <TableCell>
                  <Badge variant={statusVariant(s.status)} title={s.error ?? s.progress ?? undefined}>
                    {t(`status_${s.status}`)}
                  </Badge>
                  {s.status === 'failed' && s.error && <p className={styles.rowError}>{s.error}</p>}
                  {s.already_published && <p className={styles.muted}>{t('already_published')}</p>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
      {items && items.length > 0 && (
        <div className={styles.pager} data-snapshots-pager>
          <span>{t('range', { from: from + 1, to: from + items.length, total })}</span>
          {pages > 1 && (
            <>
              <Button
                size="sm"
                variant="ghost"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                data-snapshots-previous
              >
                {t('previous')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={page >= pages - 1}
                onClick={() => setPage((p) => p + 1)}
                data-snapshots-next
              >
                {t('next')}
              </Button>
            </>
          )}
        </div>
      )}
      <PublishSnapshotDialog
        open={open}
        org={org}
        orgs={orgs}
        t={t}
        container={container}
        onClose={() => setOpen(false)}
        onChanged={load}
      />
    </>
  );
}
