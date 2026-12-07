import React, { createContext, useContext } from 'react';
import type { DataGridTableColumn } from '@gears-frontx/ui-kit';
import { FilePenLine, FileText } from 'lucide-react';
import type { DocumentTypeDto } from '../../../../api/documentTypes';
import type { SpecRow } from '../../../../model/specRows';
import { useSpecsText } from '../../../../i18n';
import { NameCell } from '@constructor-studio/mfe-shared/grid';
import { LabelChips, LabelPicker, type LabelApply, type LabelEntry } from '@constructor-studio/mfe-shared';
import { TypeCell } from './TypeCell';
import styles from './SpecsTable.module.css';

/** What a cell needs beyond its row. The cells read it here, so the columns stay one array for the grid's life. */
export interface SpecsCells {
  projectId: string;
  workspaceId: string;
  /** #689's `snapshot.types`: what the Type menu offers. */
  types: readonly DocumentTypeDto[];
  /** The themed root the Type menu portals into. */
  container: HTMLElement | null;
  open: (row: SpecRow) => void;
  /** Labels on the documents (ADR-0084 §3.1); null where the deployment does not use them. */
  labels: SpecsLabels | null;
}

/** What the Labels column needs: the vocabulary, narrowed to what applies to documents, and the write. */
export interface SpecsLabels {
  orgId: string;
  vocabulary: { enabled: boolean | null; entries: LabelEntry[]; index: ReadonlyMap<string, LabelEntry> };
  apply: LabelApply;
  onApplied: () => void;
}

export const SpecsCellsContext = createContext<SpecsCells | null>(null);

function useCells(): SpecsCells {
  const cells = useContext(SpecsCellsContext);
  if (!cells) throw new Error('A Specs cell rendered outside SpecsCellsContext');
  return cells;
}

interface CellProps {
  item: SpecRow;
}

const DocumentCell: React.FC<CellProps> = ({ item }) => {
  const { open } = useCells();
  return (
    <NameCell
      name={item.name}
      icon={
        item.origin === 'authored' ? (
          <FilePenLine size={16} strokeWidth={1.3} />
        ) : (
          <FileText size={16} strokeWidth={1.3} />
        )
      }
      // A file whose repository is not known has no checkout to open it from.
      onOpen={item.open ? () => open(item) : undefined}
    />
  );
};

const TypeColumnCell: React.FC<CellProps> = ({ item }) => {
  const { types, projectId, workspaceId, container } = useCells();
  return (
    <TypeCell
      row={item}
      types={types}
      projectId={projectId}
      workspaceId={workspaceId}
      container={container}
    />
  );
};

const LabelsCell: React.FC<CellProps> = ({ item }) => {
  const { labels, container } = useCells();
  if (!labels || item.labels === null) return null;
  return (
    <span className={styles.labels}>
      <LabelChips vocabulary={labels.vocabulary} ids={item.labels} />
      {item.labelable && (
        <LabelPicker
          orgId={labels.orgId}
          vocabulary={labels.vocabulary}
          objects={[{ id: item.id, labels: item.labels, type: null }]}
          apply={labels.apply}
          onApplied={labels.onApplied}
          container={container}
        />
      )}
    </span>
  );
};

const ReviewCell: React.FC<CellProps> = ({ item: { review } }) => {
  const t = useSpecsText();
  switch (review.kind) {
    case 'needs_type':
      return <span className={styles.muted}>{t('review_needs_type')}</span>;
    case 'check_needed':
      return <span>{t('review_check_needed')}</span>;
    case 'findings':
      return <span className={styles.findings}>{t.count('review_findings', review.count)}</span>;
    case 'clean':
      return <span className={styles.clean}>{t.count('review_findings', 0)}</span>;
    case 'unknown':
      return <span className={styles.muted}>—</span>;
  }
};

const SourceCell: React.FC<CellProps> = ({ item: { source } }) => {
  const t = useSpecsText();
  switch (source.kind) {
    case 'repository':
      return (
        <span className={styles.source}>
          {source.fullPath}
          {source.folder && <span className={styles.muted}>{` / ${source.folder}`}</span>}
        </span>
      );
    case 'studio':
      return <span>{t('source_studio')}</span>;
    case 'gone':
      return <span className={styles.muted}>{t('source_gone')}</span>;
    case 'unknown':
      return <span className={styles.muted}>—</span>;
  }
};

/** The ids are #689's order keys (`SORT_KEYS` in `model/specRows.ts`), which the order plugin hands to `load`. */
export function specsColumns(
  t: ReturnType<typeof useSpecsText>,
  withLabels = false
): DataGridTableColumn<SpecRow>[] {
  const columns: DataGridTableColumn<SpecRow>[] = [
    { id: 'document', label: t('col_document'), component: DocumentCell },
    // Room for "Architecture Decision Record" and the menu's chevron on one line; a proposed type wraps.
    { id: 'type', label: t('col_type'), component: TypeColumnCell, width: 260 },
    { id: 'review', label: t('col_review'), component: ReviewCell, width: 140 },
    { id: 'source', label: t('col_source'), component: SourceCell },
  ];
  // Labels are not an order key: the column takes no sort.
  if (withLabels) columns.splice(3, 0, { id: 'labels', label: t('col_labels'), component: LabelsCell });
  return columns;
}
