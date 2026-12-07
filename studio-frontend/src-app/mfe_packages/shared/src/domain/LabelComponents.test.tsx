import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@gears-frontx/react', async (importOriginal) => {
  const en = (await import('./i18n/en.json')).default as Record<string, string>;
  const fill = (s: string, p?: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(p?.[k] ?? `{${k}}`));
  return {
    ...(await importOriginal<typeof import('@gears-frontx/react')>()),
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

import { LabelChips } from './LabelChips';
import { LabelFilter } from './LabelFilter';
import { LabelPickerBody } from './LabelPicker';
import { vocabularyIndex, type LabelEntry } from './labels';

afterEach(cleanup);

// Base UI's checkbox and radio build a PointerEvent, which jsdom does not have.
globalThis.PointerEvent ??= MouseEvent as unknown as typeof PointerEvent;

const entry = (over: Partial<LabelEntry> & Pick<LabelEntry, 'id' | 'name'>): LabelEntry => {
  const [namespace, key] = over.id.split('/');
  return {
    namespace,
    key,
    source: namespace,
    level: namespace === 'org' ? 'organization' : 'project',
    project_id: null,
    state: 'active',
    kind: 'flag',
    applies_to: ['*'],
    assign: 'members',
    ...over,
  };
};

const ENTRIES = [
  entry({ id: 'org/audit', name: 'Audit' }),
  entry({ id: 'org/pii', name: 'Personal data' }),
  entry({
    id: 'org/client',
    name: 'Client',
    kind: 'enum',
    exclusive: true,
    values: [
      { value: 'acme', name: 'Acme' },
      { value: 'globex', name: 'Globex' },
    ],
  }),
  entry({ id: 'project/pii', name: 'PII' }),
];
const VOCABULARY = { enabled: true, entries: ENTRIES, index: vocabularyIndex(ENTRIES) };

describe('LabelChips', () => {
  it('shows short names and adds the source only where two labels share a key', () => {
    const { container } = render(<LabelChips vocabulary={VOCABULARY} ids={['org/audit', 'org/pii', 'project/pii']} />);
    expect(screen.getByText('Audit')).toBeTruthy();
    const sources = [...container.querySelectorAll('[data-label-source]')].map((s) => s.textContent);
    expect(sources).toEqual(['organization', 'project']);
    expect(container.querySelector('[data-label="org/audit"] [data-label-source]')).toBeNull();
  });

  it('draws nothing where the edition does not use labels', () => {
    const { container } = render(<LabelChips vocabulary={{ ...VOCABULARY, enabled: false }} ids={['org/audit']} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('LabelPickerBody', () => {
  it('keeps one value of an exclusive key and writes one label operation per object', async () => {
    const apply = vi.fn().mockResolvedValue(undefined);
    const applied = vi.fn();
    render(
      <LabelPickerBody
        vocabulary={VOCABULARY}
        objects={[
          { id: 'o1', labels: ['org/client=acme'] },
          { id: 'o2', labels: ['org/audit'] },
        ]}
        apply={apply}
        onApplied={applied}
      />
    );
    const apply_ = screen.getByRole('button', { name: 'Apply' });
    expect((apply_ as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('radio', { name: 'Globex' }));
    expect(screen.getByRole('radio', { name: 'Globex' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Acme' }).getAttribute('aria-checked')).toBe('false');
    // `Audit` is on one of the two: ticking it puts it on both.
    const audit = screen.getByRole('checkbox', { name: 'Audit · on some' });
    expect(audit.getAttribute('aria-checked')).toBe('mixed');
    fireEvent.click(audit);
    fireEvent.click(apply_);

    await waitFor(() => expect(applied).toHaveBeenCalled());
    expect(apply).toHaveBeenCalledWith(['o1', 'o2'], {
      add: ['org/audit', 'org/client=globex'],
      remove: ['org/client=acme'],
    });
  });

  it('offers only the keys that apply to every object’s type', () => {
    const narrow = [...ENTRIES, entry({ id: 'org/sev', name: 'Severity', applies_to: ['risk'] })];
    render(
      <LabelPickerBody
        vocabulary={{ enabled: true, entries: narrow }}
        objects={[{ id: 'o1', labels: [], type: 'document' }]}
        model={{
          entities: [{ id: 'document' }],
          byId: new Map([['document', { id: 'document' }]]),
          buckets: [],
          canEdit: false,
          studioTypes: new Set(),
          source: 'server',
          gts: { types: {}, relations: {} },
        }}
        apply={vi.fn()}
      />
    );
    expect(screen.queryByRole('checkbox', { name: 'Severity' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Audit' })).toBeTruthy();
  });

  it('says a refusal in the reader’s words', async () => {
    const refusal = { response: { data: { context: { reason: 'DOMAIN_LABEL_PRIVILEGE_REQUIRED' } } } };
    render(
      <LabelPickerBody vocabulary={VOCABULARY} objects={[{ id: 'o1', labels: [] }]} apply={vi.fn().mockRejectedValue(refusal)} />
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Audit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Setting this label needs a privilege you do not hold.');
  });
});

describe('LabelFilter', () => {
  it('shows what is chosen and takes one label off', () => {
    const change = vi.fn();
    render(<LabelFilter vocabulary={VOCABULARY} value={['org/audit', 'org/client=acme']} onChange={change} />);
    expect(screen.getByText('Labels: 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the filter Client: Acme' }));
    expect(change).toHaveBeenCalledWith(['org/audit']);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(change).toHaveBeenLastCalledWith([]);
  });
});
