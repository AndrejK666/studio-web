/**
 * The label vocabulary a place sees (ADR-0084 §2, §5), read through the
 * shared cache: the organization's labels, and with a project its own, in one
 * `GET /studio-domain-model/v1/labels`. Whether the edition uses labels at all
 * is `labels_enabled` in `GET /types` (§8): off, nothing is read and every
 * label component draws nothing.
 */

import { useCallback, useMemo } from 'react';
import { useApiQuery, useQueryCache } from '@gears-frontx/react';
import { DOMAIN_MODEL_PATH, domainMutate, useDomainTypes } from '../data/domain';
import { gateway, gatewayKey, withQuery } from '../data/gateway';
import type { DomainMutationResult } from './domainQuery';
import {
  labelOperations,
  vocabularyIndex,
  type LabelDefinition,
  type LabelEntry,
  type LabelNamespace,
  type LabelsResponse,
} from './labels';

const LABELS_PATH = `${DOMAIN_MODEL_PATH}/labels`;

/** A vocabulary changes by an edit on its screen, which marks it stale itself. */
export const LABELS_STALE_TIME_MS = 60_000;

/** `GET /labels` for a place: the organization, or one of its projects. */
export function labelsPath(orgId: string, projectId?: string | null): string {
  return withQuery(LABELS_PATH, { organization_id: orgId, project_id: projectId ?? undefined });
}

/** `PUT` / `DELETE /labels/{namespace}/{key}`; a project's vocabulary names its project. */
export function labelPath(orgId: string, namespace: LabelNamespace, key: string, projectId?: string | null): string {
  return withQuery(`${LABELS_PATH}/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`, {
    organization_id: orgId,
    project_id: namespace === 'project' ? (projectId ?? undefined) : undefined,
  });
}

/** Adds a key to a vocabulary, or changes it (`labels.manage`). */
export function putLabel(orgId: string, namespace: LabelNamespace, key: string, projectId?: string | null) {
  return gateway().send<{ label: LabelEntry }, LabelDefinition>('PUT', labelPath(orgId, namespace, key, projectId));
}

/** Takes a key out of a vocabulary; the objects keep it, hidden (`labels.manage`). */
export function deleteLabel(orgId: string, namespace: LabelNamespace, key: string, projectId?: string | null) {
  return gateway().send<void, void>('DELETE', labelPath(orgId, namespace, key, projectId));
}

/** Sets and removes the same labels on every object of `objectIds`, in one `POST /mutate`. */
export function applyLabels(
  orgId: string,
  objectIds: readonly string[],
  change: { add: readonly string[]; remove: readonly string[] }
): Promise<DomainMutationResult | null> {
  const operations = labelOperations(objectIds, change);
  if (operations.length === 0) return Promise.resolve(null);
  return domainMutate(orgId).fetch({ operations });
}

/** What a label component needs of a place's vocabulary. */
export interface LabelVocabulary {
  /** Whether the edition uses labels; null until `/types` answers. */
  enabled: boolean | null;
  loading: boolean;
  error: unknown;
  /** The keys the place sees, the organization's first. */
  entries: LabelEntry[];
  /** The same, by entry id (`org/client`). */
  index: Map<string, LabelEntry>;
  canManageOrganization: boolean;
  canManageProject: boolean;
  /** Reads it again, after a change made here. */
  reload: () => void;
}

const NONE: LabelEntry[] = [];

/**
 * The vocabulary of the organization `orgId`, with `projectId` that project's
 * place: `org/*` and its own `project/*`. Idle without an organization, and
 * when the edition does not use labels.
 */
export function useLabelVocabulary(orgId: string | null | undefined, projectId?: string | null): LabelVocabulary {
  const types = useDomainTypes(orgId);
  const enabled = types.data ? types.data.labels_enabled === true : types.isError ? false : null;
  const descriptor = useMemo(
    () => gateway().get<LabelsResponse>(labelsPath(orgId ?? '', projectId), { staleTime: LABELS_STALE_TIME_MS }),
    [orgId, projectId]
  );
  const read = useApiQuery<LabelsResponse>(descriptor, { enabled: !!orgId && enabled === true });
  const cache = useQueryCache();
  const reload = useCallback(() => {
    if (orgId) void cache.invalidate(gatewayKey(labelsPath(orgId, projectId)));
  }, [cache, orgId, projectId]);
  const entries = read.data?.items ?? NONE;
  const index = useMemo(() => vocabularyIndex(entries), [entries]);
  return {
    enabled,
    loading: enabled === null || (enabled === true && read.isLoading),
    error: read.isError ? read.error : null,
    entries,
    index,
    canManageOrganization: read.data?.can_manage_organization === true,
    canManageProject: read.data?.can_manage_project === true,
    reload,
  };
}
