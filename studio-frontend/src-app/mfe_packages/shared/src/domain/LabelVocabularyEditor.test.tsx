import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

vi.mock('../data/domain', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/domain')>()),
  invalidateDomainObjects: () => undefined,
  useDomainTypes: () => ({
    data: {
      can_edit_model: false,
      labels_enabled: true,
      ontology: {
        entities: [
          { id: 'risk', name: 'Risk' },
          { id: 'document', name: 'Document' },
        ],
      },
    },
    error: null,
    isError: false,
    isLoading: false,
  }),
}));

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

// Base UI's radio and switch build a PointerEvent, which jsdom does not have.
globalThis.PointerEvent ??= MouseEvent as unknown as typeof PointerEvent;

const input = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
const previewIds = () => [...document.querySelectorAll('[data-label-preview-id]')].map((n) => n.textContent);
const openNew = () => {
  render(<LabelVocabularyEditor orgId="o1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Add a label' }));
};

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

  it('makes the key from the name until it is typed, and keeps a saved key fixed', () => {
    vocab.value = vocabulary([entry({ id: 'org/audit', name: 'Audit' })]);
    openNew();
    type(input('[data-label-name]'), 'Under Audit 2026');
    expect(input('[data-label-key-input]').value).toBe('under-audit-2026');
    expect(previewIds()).toEqual(['org/under-audit-2026']);
    type(input('[data-label-key-input]'), 'ua');
    type(input('[data-label-name]'), 'Under audit');
    expect(input('[data-label-key-input]').value).toBe('ua');
    fireEvent.click(document.querySelector('[data-label-key-reset]')!);
    expect(input('[data-label-key-input]').value).toBe('under-audit');
    type(input('[data-label-key-input]'), 'audit');
    expect(screen.getByText('This vocabulary already has the key “audit”.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    render(<LabelVocabularyEditor orgId="o1" />);
    fireEvent.click(document.querySelector('[data-label-edit="org/audit"]')!);
    expect(input('[data-label-key-input]').readOnly).toBe(true);
    expect(screen.getByText('Fixed once saved.')).toBeTruthy();
    expect([...document.querySelectorAll('[data-label-editor] h3')].map((h) => h.textContent)).toEqual([
      '1Meaning',
      '2Appearance',
      '3Rules',
    ]);
  });

  it('shows the values editor for a choice, previews each value, and saves them in order, exclusive', async () => {
    vocab.value = vocabulary([]);
    openNew();
    expect(document.querySelector('[data-label-values]')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Choice from a list' }));
    expect(document.querySelector('[data-label-values]')).toBeTruthy();
    expect([...document.querySelectorAll('[data-label-editor] h3')].map((h) => h.textContent)).toEqual([
      '1Meaning',
      '2Values',
      '3Appearance',
      '4Rules',
    ]);
    type(input('[data-label-name]'), 'Client');
    for (const name of ['Acme', 'Globex', 'Initech']) {
      fireEvent.click(document.querySelector('[data-label-value-add]')!);
      const names = document.querySelectorAll('[data-label-value-name]');
      type(names[names.length - 1], name);
    }
    expect(previewIds()).toEqual(['org/client=acme', 'org/client=globex', 'org/client=initech']);
    fireEvent.click(screen.getByRole('button', { name: 'Move initech up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Colour of acme' }));
    const acmeColour = within(await screen.findByRole('radiogroup', { name: 'Colour of acme' }));
    fireEvent.click(acmeColour.getByRole('radio', { name: 'Success' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Only one value per object' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({
      kind: 'enum',
      exclusive: true,
      values: [
        { value: 'acme', name: 'Acme', color: 'success' },
        { value: 'initech', name: 'Initech' },
        { value: 'globex', name: 'Globex' },
      ],
    });
  });

  it('sets the colour from a swatch and narrows the types from the model', async () => {
    vocab.value = vocabulary([]);
    openNew();
    type(input('[data-label-name]'), 'Audit');
    const danger = screen.getByRole('radio', { name: 'Danger' });
    fireEvent.click(danger);
    expect(danger.getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('[data-label-preview] [data-label="org/audit"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Icon: No icon' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'shield-alert' }));
    await waitFor(() => expect(screen.queryByRole('radiogroup', { name: 'Icon' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Icon: shield-alert' })).toBeTruthy();
    const all = screen.getByRole('switch', { name: 'Every type, subtypes included' });
    fireEvent.click(all);
    expect(screen.getByText('Choose at least one type, or every type.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Risk' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({
      name: 'Audit',
      kind: 'flag',
      color: 'danger',
      icon: 'lucide:shield-alert',
      applies_to: ['risk'],
      assign: 'members',
    });
  });
});
