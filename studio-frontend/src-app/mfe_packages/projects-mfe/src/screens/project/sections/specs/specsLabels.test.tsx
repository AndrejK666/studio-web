import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@gears-frontx/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@gears-frontx/react')>()),
  useScreenTranslations: () => ({ isLoaded: true }),
  useTranslation: () => ({ language: 'en', t: (key: string) => key }),
}));

import { vocabularyIndex, type LabelEntry } from '@constructor-studio/mfe-shared';
import { documentLabelEntries } from '../../../../model/specLabels';
import type { SpecRow } from '../../../../model/specRows';
import { SpecsCellsContext, specsColumns, type SpecsCells } from './specsColumns';

afterEach(cleanup);

const entry = (id: string, name: string, appliesTo: string[] = ['*']): LabelEntry => {
  const [namespace, key] = id.split('/');
  return {
    id,
    name,
    namespace,
    key,
    source: namespace,
    level: 'organization',
    project_id: null,
    state: 'active',
    kind: 'flag',
    applies_to: appliesTo,
    assign: 'members',
  } as LabelEntry;
};

const ENTRIES = [
  entry('org/audit', 'Audit'),
  entry('org/pii', 'Personal data', ['document']),
  entry('org/owned', 'Owned', ['managed-object']),
  entry('org/client', 'Client', ['team']),
];

const t = ((key: string) => key) as unknown as Parameters<typeof specsColumns>[0];

const row = (over: Partial<SpecRow> = {}): SpecRow => ({
  id: 'b-1',
  origin: 'repository',
  name: 'prd.md',
  state: 'confirmed',
  type: null,
  review: { kind: 'unknown' },
  source: { kind: 'unknown' },
  open: null,
  location: '',
  typeEditable: true,
  checkable: false,
  failing: false,
  labels: ['org/audit'],
  labelable: true,
  ...over,
});

function cells(labels: SpecsCells['labels']): SpecsCells {
  return { projectId: 'p', workspaceId: 'w', types: [], container: null, open: () => {}, labels };
}

const ON: SpecsCells['labels'] = {
  orgId: 'o',
  vocabulary: { enabled: true, entries: documentLabelEntries(ENTRIES), index: vocabularyIndex(ENTRIES) },
  apply: vi.fn(async () => null),
  onApplied: () => {},
};

function renderLabels(item: SpecRow, labels: SpecsCells['labels']) {
  const column = specsColumns(t, true).find((c) => c.id === 'labels');
  const Cell = column!.component as React.FC<{ item: SpecRow }>;
  return render(
    <SpecsCellsContext.Provider value={cells(labels)}>
      <Cell item={item} />
    </SpecsCellsContext.Provider>
  );
}

describe('labels on spec documents (ADR-0084 §3.1)', () => {
  it('offers the labels that apply to a document: its own type, its bases, or every type', () => {
    expect(documentLabelEntries(ENTRIES).map((e) => e.id)).toEqual(['org/audit', 'org/pii', 'org/owned']);
  });

  it('has a Labels column only where the deployment uses labels', () => {
    expect(specsColumns(t).map((c) => c.id)).not.toContain('labels');
    expect(specsColumns(t, true).map((c) => c.id)).toEqual(['document', 'type', 'review', 'labels', 'source']);
  });

  it('shows the chips and a picker on a document the project can label', () => {
    renderLabels(row(), ON);
    expect(screen.getByText('Audit')).toBeTruthy();
    expect(document.querySelector('[data-label-picker-open]')).not.toBeNull();
  });

  it('shows the chips without a picker on a row that takes no labels', () => {
    renderLabels(row({ labelable: false }), ON);
    expect(screen.getByText('Audit')).toBeTruthy();
    expect(document.querySelector('[data-label-picker-open]')).toBeNull();
  });

  it('shows nothing where labels are off', () => {
    const { container } = renderLabels(row({ labels: null }), null);
    expect(container.textContent).toBe('');
  });
});
