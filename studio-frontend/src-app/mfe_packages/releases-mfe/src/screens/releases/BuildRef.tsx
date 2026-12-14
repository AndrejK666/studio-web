/**
 * The ref "Build in <environment>" takes, beside the button: the project's
 * branches as the server's checkout last fetched them, newest first, opening
 * on the branch last pushed from the IDE (else the base), and any tag or
 * commit typed in.
 */

import React, { useEffect, useId, useState } from 'react';
import { Input } from '@gears-frontx/ui-kit';
import type { BuildRefs } from '../../api/types';
import { refError, refOptions } from '../../model/build-ref';
import { useApi, useReleases } from './parts';
import styles from './ReleasesScreen.module.css';

/** The project's refs, read while `enabled`, again each `round`; `null` until (or unless) the server answers. */
export function useBuildRefs(projectId: string, enabled: boolean, round: number): BuildRefs | null {
  const api = useApi();
  const [refs, setRefs] = useState<BuildRefs | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    // An older backend has no such read: the button then builds the base, as before.
    api
      .buildRefs({ projectId })
      .fetch({ staleTime: 0 })
      .then(
        (r) => {
          if (live) setRefs(r);
        },
        () => undefined
      );
    return () => {
      live = false;
    };
  }, [api, projectId, enabled, round]);
  return refs;
}

export const BuildRefPicker: React.FC<{
  refs: BuildRefs | null;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}> = ({ refs, value, onChange, disabled }) => {
  const { t } = useReleases();
  const listId = useId();
  const options = refOptions(refs);
  const chosen = options.find((o) => o.name === value.trim());
  const invalid = refError(value) !== null;
  return (
    <span className={styles.row} data-build-ref-picker>
      <Input
        className={styles.refInput}
        list={listId}
        value={value}
        disabled={disabled}
        placeholder={refs?.base_branch || t('build_ref_placeholder')}
        aria-label={t('build_ref')}
        aria-invalid={invalid || undefined}
        title={invalid ? t('build_ref_invalid') : t('build_ref_title')}
        onChange={(e) => onChange(e.target.value)}
        data-build-ref
      />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o.name} value={o.name} data-build-ref-option={o.name}>
            {[o.shortSha, o.base ? t('build_ref_base') : null, o.subject].filter(Boolean).join(' · ')}
          </option>
        ))}
      </datalist>
      {chosen?.shortSha ? (
        <code className={styles.muted} title={chosen.subject ?? undefined} data-build-ref-commit>
          {chosen.shortSha}
        </code>
      ) : null}
      {invalid ? (
        <span className={styles.muted} role="alert" data-build-ref-invalid>
          {t('build_ref_invalid')}
        </span>
      ) : refs && !refs.synced ? (
        <span className={styles.muted} data-build-ref-unsynced>
          {t('build_ref_not_synced')}
        </span>
      ) : null}
    </span>
  );
};
