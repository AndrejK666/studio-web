/**
 * "Publish a snapshot": the vendor's repository at a ref, through one of this
 * organization's Git connections, into a company's repository through one of
 * the company organization's Git connections. Sent, the run is followed here
 * until it ends: the commit and a link to the company's repository, or why it
 * failed.
 *
 * The form keeps only what the person chose; every default (the only
 * connection, the only other organization, the company's name, the product
 * name, the company's repository) is derived from what was read, so nothing
 * is copied into state behind their back.
 */

import React, { useEffect, useRef, useState } from 'react';
import { apiRegistry } from '@gears-frontx/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
  NativeSelect,
  NativeSelectOption,
  Switch,
} from '@gears-frontx/ui-kit';
import type { ConnectionDto, RemoteRepoDto, StudioRun, Tenant } from '@constructor-studio/mfe-shared';
import { VendorCodeApiService } from '../../api/VendorCodeApiService';
import {
  EMPTY_DRAFT,
  defaultLabel,
  defaultOwner,
  defaultTargetRepository,
  draftProblem,
  gitConnections,
  isSettled,
  publishBody,
  repositoryUrl,
  shortCommit,
  type SnapshotDraft,
} from '../../model/snapshots';
import { errText, type Text } from './text';
import styles from './VendorSnapshotsScreen.module.css';

/** How often the publishing run is read. */
export const RUN_POLL_MS = 2000;
/** How many of the source connection's repositories a search shows. */
const REPOSITORY_HITS = 20;
/** How many of the target connection's repositories its owner is guessed from. */
const TARGET_SAMPLE = 100;

type Phase =
  | { kind: 'form' }
  | { kind: 'sending' }
  | { kind: 'running'; runId: string; progress: string | null }
  | { kind: 'done'; run: StudioRun }
  | { kind: 'failed'; reason: string };

/** The fields a person typed into, which their default no longer fills. */
interface Touched {
  label: boolean;
  company: boolean;
  target: boolean;
}

const UNTOUCHED: Touched = { label: false, company: false, target: false };

interface Props {
  /** The vendor's organization: the source's tenant and where the run is filed. */
  org: { id: string; name: string };
  /** The organizations the caller may publish into; null while read. */
  orgs: Tenant[] | null;
  t: Text;
  onClose: () => void;
  /** A snapshot was queued or its run ended: the list is read again. */
  onChanged: () => void;
}

export function PublishSnapshotDialog({
  open,
  container,
  ...props
}: Props & {
  open: boolean;
  container: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && props.onClose()}>
      {open && (
        <DialogContent container={container} size="lg" closeLabel={props.t('close')} className={styles.dialog}>
          {/* Mounted per opening: a dialog opened again starts from nothing. */}
          <PublishForm {...props} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function PublishForm({ org, orgs, t, onClose, onChanged }: Props) {
  const api = apiRegistry.getService(VendorCodeApiService);
  const [draft, setDraft] = useState<SnapshotDraft>(EMPTY_DRAFT);
  const [touched, setTouched] = useState<Touched>(UNTOUCHED);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [error, setError] = useState<string | null>(null);
  const [sourceConns, setSourceConns] = useState<ConnectionDto[] | null>(null);
  /** The target organization's Git connections, with the organization they were read for. */
  const [targetRead, setTargetRead] = useState<{ orgId: string; items: ConnectionDto[] } | null>(null);
  const [search, setSearch] = useState('');
  const [repos, setRepos] = useState<RemoteRepoDto[] | null>(null);
  /** The owner guessed for a target connection, with the connection it was guessed for. */
  const [ownerRead, setOwnerRead] = useState<{ connectionId: string; owner: string } | null>(null);

  const set = (patch: Partial<SnapshotDraft>) => setDraft((x) => ({ ...x, ...patch }));

  // The draft as it will be sent: the person's choices over the defaults.
  const others = (orgs ?? []).filter((o) => o.id !== org.id);
  const sourceConnectionId = draft.sourceConnectionId || (sourceConns?.length === 1 ? sourceConns[0].id : '');
  const targetOrgId = draft.targetOrgId || (others.length === 1 ? others[0].id : '');
  const targetOrg = orgs?.find((o) => o.id === targetOrgId) ?? null;
  const targetConns = targetRead?.orgId === targetOrgId ? targetRead.items : null;
  const targetConnectionId = draft.targetConnectionId || (targetConns?.length === 1 ? targetConns[0].id : '');
  const targetConn = targetConns?.find((c) => c.id === targetConnectionId) ?? null;
  const owner = targetConn && ownerRead?.connectionId === targetConn.id ? ownerRead.owner : '';
  const d: SnapshotDraft = {
    ...draft,
    sourceConnectionId,
    targetOrgId,
    targetConnectionId,
    targetRepository: touched.target ? draft.targetRepository : defaultTargetRepository(owner, draft.sourceRepository),
    label: touched.label ? draft.label : defaultLabel(draft.sourceRepository),
    company: touched.company ? draft.company : (targetOrg?.name ?? ''),
  };

  // This organization's Git connections.
  useEffect(() => {
    let live = true;
    api
      .connections({ tenantId: org.id })
      .fetch({ staleTime: 0 })
      .then((list) => {
        if (live) setSourceConns(gitConnections(list?.items ?? []));
      })
      .catch((e: unknown) => {
        if (!live) return;
        setSourceConns([]);
        setError(errText(e));
      });
    return () => {
      live = false;
    };
  }, [api, org.id]);

  // The source connection's repositories matching the search, a moment after typing stops.
  useEffect(() => {
    if (!sourceConnectionId) return;
    let live = true;
    const timer = setTimeout(() => {
      api
        .repositories({
          connectionId: sourceConnectionId,
          tenantId: org.id,
          search: search.trim() || undefined,
          limit: REPOSITORY_HITS,
        })
        .fetch({ staleTime: 0 })
        .then((list) => {
          if (live) setRepos(list?.items ?? []);
        })
        .catch((e: unknown) => {
          if (!live) return;
          setRepos([]);
          setError(errText(e));
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, org.id, sourceConnectionId, search]);

  // The company's organization's Git connections.
  useEffect(() => {
    if (!targetOrgId) return;
    let live = true;
    api
      .connections({ tenantId: targetOrgId })
      .fetch({ staleTime: 0 })
      .then((list) => {
        if (live) setTargetRead({ orgId: targetOrgId, items: gitConnections(list?.items ?? []) });
      })
      .catch((e: unknown) => {
        if (!live) return;
        setTargetRead({ orgId: targetOrgId, items: [] });
        setError(errText(e));
      });
    return () => {
      live = false;
    };
  }, [api, targetOrgId]);

  // The owner the company's repository goes under: where the connection's repositories live.
  useEffect(() => {
    if (!targetConn) return;
    let live = true;
    const guessed = (repos: RemoteRepoDto[]) => {
      if (live) setOwnerRead({ connectionId: targetConn.id, owner: defaultOwner(repos, targetConn.account) });
    };
    api
      .repositories({ connectionId: targetConn.id, tenantId: targetOrgId, limit: TARGET_SAMPLE })
      .fetch({ staleTime: 0 })
      .then((list) => guessed(list?.items ?? []))
      // Nothing listed: the default owner.
      .catch(() => guessed([]));
    return () => {
      live = false;
    };
  }, [api, targetConn, targetOrgId]);

  const pick = (repo: RemoteRepoDto) =>
    set({ sourceRepository: repo.full_path, gitRef: repo.default_branch || 'main' });

  // The run, read until it ends. The callbacks through a ref: a new one must not restart the reads.
  const latest = useRef({ onChanged, t });
  useEffect(() => {
    latest.current = { onChanged, t };
  });
  const runId = phase.kind === 'running' ? phase.runId : null;
  useEffect(() => {
    if (!runId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      api
        .run({ runId, tenantId: org.id })
        .fetch({ staleTime: 0 })
        .then((run) => {
          if (!live) return;
          if (isSettled(run.state)) {
            setPhase(
              run.state === 'succeeded'
                ? { kind: 'done', run }
                : { kind: 'failed', reason: run.last_error || latest.current.t(`status_${run.state}`) }
            );
            latest.current.onChanged();
            return;
          }
          setPhase({ kind: 'running', runId, progress: run.progress });
          timer = setTimeout(read, RUN_POLL_MS);
        })
        .catch(() => {
          // A read that failed says nothing about the run: try again.
          if (live) timer = setTimeout(read, RUN_POLL_MS);
        });
    };
    read();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [api, runId, org.id]);

  const problem = draftProblem(d);
  const submit = async () => {
    if (problem) return;
    setError(null);
    setPhase({ kind: 'sending' });
    try {
      const accepted = await api.publish.fetch(publishBody(d, org.id));
      setPhase({ kind: 'running', runId: accepted.run_id, progress: null });
      onChanged();
    } catch (e) {
      setPhase({ kind: 'form' });
      setError(errText(e));
    }
  };

  const targetLink = targetConn ? repositoryUrl(targetConn.base_url, d.targetRepository.trim()) : null;
  const editing = phase.kind === 'form' || phase.kind === 'sending';

  return (
    <section className={styles.dialogBody} data-publish-dialog>
      <DialogHeader>
        <DialogTitle>{t('dialog_title')}</DialogTitle>
        <DialogDescription>{t('dialog_hint', { org: org.name })}</DialogDescription>
      </DialogHeader>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {editing ? (
        <FieldGroup>
          <FieldSet>
            <FieldLegend>{t('source')}</FieldLegend>
            <Field>
              <FieldLabel htmlFor="vs-source-connection">{t('connection')}</FieldLabel>
              <NativeSelect
                id="vs-source-connection"
                value={d.sourceConnectionId}
                onChange={(e) => {
                  set({ sourceConnectionId: e.target.value, sourceRepository: '', gitRef: '' });
                  setRepos(null);
                }}
                data-source-connection
              >
                <NativeSelectOption value="">{t('choose')}</NativeSelectOption>
                {(sourceConns ?? []).map((c) => (
                  <NativeSelectOption key={c.id} value={c.id}>
                    {c.label || c.provider} ({c.provider})
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {sourceConns?.length === 0 && <FieldDescription>{t('no_source_connections')}</FieldDescription>}
            </Field>
            {d.sourceConnectionId && (
              <Field>
                <FieldLabel htmlFor="vs-source-search">{t('repository')}</FieldLabel>
                <Input
                  id="vs-source-search"
                  value={search}
                  placeholder={t('search_repositories')}
                  onChange={(e) => setSearch(e.target.value)}
                  data-source-search
                />
                <ul className={styles.repoList} data-source-repositories>
                  {repos === null ? (
                    <li className={styles.muted}>{t('reading')}</li>
                  ) : repos.length === 0 ? (
                    <li className={styles.muted}>{t('no_repositories')}</li>
                  ) : (
                    repos.map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          className={styles.repo}
                          aria-pressed={d.sourceRepository === r.full_path}
                          onClick={() => pick(r)}
                          data-source-repository={r.full_path}
                        >
                          <code className={styles.code}>{r.full_path}</code>
                          {r.default_branch && <span className={styles.muted}> · {r.default_branch}</span>}
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              </Field>
            )}
            {d.sourceRepository && (
              <Field>
                <FieldLabel htmlFor="vs-ref">{t('ref')}</FieldLabel>
                <Input id="vs-ref" value={d.gitRef} onChange={(e) => set({ gitRef: e.target.value })} data-source-ref />
                <FieldDescription>{t('ref_hint', { repository: d.sourceRepository })}</FieldDescription>
              </Field>
            )}
          </FieldSet>

          <FieldSet>
            <FieldLegend>{t('target')}</FieldLegend>
            <Field>
              <FieldLabel htmlFor="vs-target-org">{t('organization')}</FieldLabel>
              <NativeSelect
                id="vs-target-org"
                value={d.targetOrgId}
                onChange={(e) => set({ targetOrgId: e.target.value, targetConnectionId: '' })}
                data-target-org
              >
                <NativeSelectOption value="">{t('choose')}</NativeSelectOption>
                {(orgs ?? []).map((o) => (
                  <NativeSelectOption key={o.id} value={o.id}>
                    {o.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {orgs?.length === 0 && <FieldDescription>{t('no_organizations')}</FieldDescription>}
            </Field>
            {d.targetOrgId && (
              <Field>
                <FieldLabel htmlFor="vs-target-connection">{t('connection')}</FieldLabel>
                <NativeSelect
                  id="vs-target-connection"
                  value={d.targetConnectionId}
                  onChange={(e) => set({ targetConnectionId: e.target.value })}
                  data-target-connection
                >
                  <NativeSelectOption value="">{t('choose')}</NativeSelectOption>
                  {(targetConns ?? []).map((c) => (
                    <NativeSelectOption key={c.id} value={c.id}>
                      {c.label || c.provider} ({c.provider})
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                {targetConns?.length === 0 && (
                  <FieldDescription>{t('no_target_connections', { org: targetOrg?.name ?? '' })}</FieldDescription>
                )}
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="vs-target-repository">{t('target_repository')}</FieldLabel>
              <Input
                id="vs-target-repository"
                value={d.targetRepository}
                placeholder="glasshouse/learn"
                onChange={(e) => {
                  setTouched((x) => ({ ...x, target: true }));
                  set({ targetRepository: e.target.value });
                }}
                data-target-repository
              />
              <FieldDescription>{t('target_repository_hint')}</FieldDescription>
            </Field>
          </FieldSet>

          <FieldSet>
            <Field>
              <FieldLabel htmlFor="vs-label">{t('label')}</FieldLabel>
              <Input
                id="vs-label"
                value={d.label}
                onChange={(e) => {
                  setTouched((x) => ({ ...x, label: true }));
                  set({ label: e.target.value });
                }}
                data-snapshot-label
              />
              <FieldDescription>{t('label_hint')}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="vs-company">{t('company')}</FieldLabel>
              <Input
                id="vs-company"
                value={d.company}
                onChange={(e) => {
                  setTouched((x) => ({ ...x, company: true }));
                  set({ company: e.target.value });
                }}
                data-snapshot-company
              />
            </Field>
            <label className={styles.control}>
              <Switch size="sm" checked={d.private} onCheckedChange={(on) => set({ private: on })} data-snapshot-private />
              {t('private')}
            </label>
          </FieldSet>
        </FieldGroup>
      ) : phase.kind === 'running' ? (
        <p role="status" className={styles.notice} data-publish-running>
          {t('publishing')}
          {phase.progress ? ` — ${phase.progress}` : ''}
        </p>
      ) : phase.kind === 'done' ? (
        <div role="status" className={styles.notice} data-publish-done>
          <p className={styles.strong}>{phase.run.summary || t('published')}</p>
          {typeof phase.run.result?.commit === 'string' && (
            <p>
              {t('commit')}: <code className={styles.code}>{shortCommit(phase.run.result.commit)}</code>
              {typeof phase.run.result?.branch === 'string' && ` (${phase.run.result.branch})`}
            </p>
          )}
          {targetLink && (
            <a href={targetLink} target="_blank" rel="noreferrer" data-publish-link>
              {t('open_repository')}
            </a>
          )}
        </div>
      ) : (
        <p role="alert" className={styles.error} data-publish-failed>
          {t('failed', { reason: phase.reason })}
        </p>
      )}
      <DialogFooter>
        {editing ? (
          <>
            <Button variant="outline" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button
              onClick={() => void submit()}
              disabled={!!problem || phase.kind === 'sending'}
              title={problem ? t(`problem_${problem}`) : undefined}
              data-publish-submit
            >
              {phase.kind === 'sending' ? t('sending') : t('publish_submit')}
            </Button>
          </>
        ) : phase.kind === 'failed' ? (
          <>
            <Button variant="outline" onClick={onClose}>
              {t('close')}
            </Button>
            <Button onClick={() => setPhase({ kind: 'form' })} data-publish-again>
              {t('back_to_form')}
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={onClose}>
            {phase.kind === 'running' ? t('close_keep_running') : t('close')}
          </Button>
        )}
      </DialogFooter>
    </section>
  );
}
