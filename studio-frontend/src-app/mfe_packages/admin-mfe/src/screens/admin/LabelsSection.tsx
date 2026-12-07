/**
 * Organization › Labels (ADR-0084 §7): the organization's label vocabulary,
 * kept by whoever holds `labels.manage` in it. The editor is mfe-shared's, the
 * one Project › Settings shows a project's own vocabulary with. The shell
 * lists this tab only where the edition uses labels (the screen needs the
 * `label` type, which the shell counts as absent while labels are off).
 */

import { useLabelText, useOrganization, LabelVocabularyEditor } from '@constructor-studio/mfe-shared';
import { Header, useAdmin } from './common';
import styles from './Admin.module.css';

export function LabelsSection() {
  const { container } = useAdmin();
  const { t } = useLabelText();
  const { org, loading } = useOrganization();
  if (loading) return <p className={styles.muted}>{t('reading')}</p>;
  if (!org) return <p className={styles.muted}>{t('no_org')}</p>;
  return (
    <div data-labels-section>
      <Header title={t('labels')} />
      <LabelVocabularyEditor key={org.id} orgId={org.id} container={container} />
    </div>
  );
}
