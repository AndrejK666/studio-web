import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LabelEntry } from './labels';

const { vocab, sent } = vi.hoisted(() => ({
  vocab: { value: null as unknown },
  sent: [] as { method: string; args: unknown[]; body?: unknown }[],
}));

vi.mock('@gears-frontx/react', async (importOriginal) => {
  const en = (await import('./i18n/en.json')).default as Record<string, string>;
  const fill = (s: string, p?: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(p?.[k] ?? `{${k}}`));
  return {
    ...(await importOriginal<typeof import('@gears-frontx/react')>()),
    useQueryCache: () => ({ invalidate: () => undefined, invalidateMany: () => undefined }),
    useScreenTranslations: () => ({ isLoaded: true }),
    useTranslation: () => ({
      language: 'en',
      t: (key: string, p?: Record<string, unknown>) => {
        const own = key.replace(/^screen\.shared\.labels:/, '');
        return own in en ? fill(en[own], p) : key;
      },
    }),
  };
});

vi.mock('./useLabelVocabulary', () => ({
  useLabelVocabulary: () => vocab.value,
  putLabel: (...args: unknown[]) => ({
    fetch: (body: unknown) => {
      sent.push({ method: 'PUT', args, body });
      return Promise.resolve({});
    },
  }),
  deleteLabel: (...args: unknown[]) => ({
    fetch: () => {
      sent.push({ method: 'DELETE', args });
      return Promise.resolve(undefined);
    },
  }),
}));

import { LabelVocabularyEditor } from './LabelVocabularyEditor';

afterEach(cleanup);

const entry = (over: Partial<LabelEntry> & Pick<LabelEntry, 'id' | 'name'>): LabelEntry => {
  const [namespace, key] = over.id.split('/');
  return {
    namespace,
    key,
    source: namespace,
    level: namespace === 'org' ? 'organization' : 'project',
    project_id: namespace === 'project' ? 'p1' : null,
    state: 'active',
    kind: 'flag',
    applies_to: ['*'],
    assign: 'members',
    ...over,
  };
};

const vocabulary = (entries: LabelEntry[], over: Record<string, unknown> = {}) => ({
  enabled: true,
  loading: false,
  error: null,
  entries,
  index: new Map(entries.map((e) => [e.id, e])),
  canManageOrganization: true,
  canManageProject: true,
  reload: vi.fn(),
  ...over,
});

beforeEach(() => {
  sent.length = 0;
});

describe('LabelVocabularyEditor', () => {
  it('adds an organization label with its key made from its name', async () => {
    vocab.value = vocabulary([entry({ id: 'org/audit', name: 'Audit' })]);
    render(<LabelVocabularyEditor orgId="o1" />);
    expect(document.querySelector('[data-label-entry="org/audit"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add a label' }));
    fireEvent.change(document.querySelector('[data-label-name]')!, { target: { value: 'Blocked by vendor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      method: 'PUT',
      args: ['o1', 'org', 'blocked-by-vendor', null],
      body: { name: 'Blocked by vendor', kind: 'flag', applies_to: ['*'], assign: 'members' },
    });
  });

  it('keeps a project’s own labels, shows the organization’s read-only, and deletes after asking', async () => {
    vocab.value = vocabulary([entry({ id: 'org/audit', name: 'Audit' }), entry({ id: 'project/vendor', name: 'Vendor' })]);
    render(<LabelVocabularyEditor orgId="o1" projectId="p1" />);
    expect(screen.getByText('From the organization')).toBeTruthy();
    expect(document.querySelector('[data-label-delete="org/audit"]')).toBeNull();
    fireEvent.click(document.querySelector('[data-label-delete="project/vendor"]')!);
    fireEvent.click(document.querySelector('[data-label-delete-confirm]')!);
    await waitFor(() => expect(sent).toEqual([{ method: 'DELETE', args: ['o1', 'project', 'vendor', 'p1'] }]));
  });

  it('offers no change to whoever does not keep the vocabulary, and says labels are off', () => {
    vocab.value = vocabulary([entry({ id: 'org/audit', name: 'Audit' })], { canManageOrganization: false });
    const { unmount } = render(<LabelVocabularyEditor orgId="o1" />);
    expect(screen.queryByRole('button', { name: 'Add a label' })).toBeNull();
    expect(document.querySelector('[data-label-edit]')).toBeNull();
    expect(screen.getByText('Only people holding labels.manage here change this vocabulary.')).toBeTruthy();
    unmount();
    vocab.value = vocabulary([], { enabled: false });
    render(<LabelVocabularyEditor orgId="o1" />);
    expect(screen.getByText('Labels are off in this deployment.')).toBeTruthy();
  });
});
