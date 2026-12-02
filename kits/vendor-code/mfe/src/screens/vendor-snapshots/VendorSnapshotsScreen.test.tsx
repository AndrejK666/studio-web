import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VendorSnapshot } from '../../api/types';

const ROOT = '00000000-0000-0000-0000-000000000001';

const { service, org } = vi.hoisted(() => ({
  service: {} as Record<string, unknown>,
  org: { value: { id: 'vendor', name: 'FrontX vendor' } as { id: string; name: string } | null },
}));

vi.mock('../../i18n', () => {
  const t = (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key);
  return { useVendorSnapshotsTranslations: () => ({ t, loading: false }) };
});
vi.mock('@constructor-studio/mfe-shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@constructor-studio/mfe-shared')>()),
  useOrganization: () => ({ org: org.value, loading: false, failed: false }),
  useHostChrome: () => ({ containerRef: { current: null }, dataTheme: 'light', language: 'en' }),
}));
vi.mock('@gears-frontx/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@gears-frontx/react')>()),
  apiRegistry: { getService: () => service },
}));

import { VendorSnapshotsScreen } from './VendorSnapshotsScreen';

const answer = (value: unknown) => ({
  fetch: () => (value instanceof Error ? Promise.reject(value) : Promise.resolve(value)),
});

const tenant = (id: string, name: string) => ({ id, name, status: 'active', self_managed: false, depth: 1, child_count: 0 });

const connection = (id: string, provider: string, base_url: string, owner: string) => ({
  id,
  owner_tenant_id: owner,
  provider,
  label: id,
  account: 'bot',
  base_url,
  scope: 'organization',
  secret_ref: '',
  created_at_epoch_secs: 0,
});

const published: VendorSnapshot = {
  run_id: 'r0',
  status: 'succeeded',
  source_connection_id: 'gh',
  source_repository: 'frontend/learn',
  git_ref: 'v1.3',
  target_tenant: 'company',
  target_connection_id: 'gitea',
  target_repository: 'glasshouse/learn',
  label: 'Learn',
  company: 'Constructor Labs',
  private: true,
  branch: 'main',
  commit: '0123456789abcdef',
  requested_by: 'me',
  created_at: '2026-12-01T10:00:00Z',
};

let publish: ReturnType<typeof vi.fn>;

beforeEach(() => {
  org.value = { id: 'vendor', name: 'FrontX vendor' };
  publish = vi.fn(() => Promise.resolve({ run_id: 'r1', status: 'queued' }));
  Object.assign(service, {
    me: answer({ subject_id: 'me', subject_tenant_id: ROOT }),
    organizations: () => answer({ items: [tenant('vendor', 'FrontX vendor'), tenant('company', 'Constructor Labs')] }),
    memberships: answer({ items: [] }),
    tenant: () => answer(null),
    snapshots: () => answer({ items: [published], total: 1 }),
    connections: ({ tenantId }: { tenantId: string }) =>
      answer({
        items:
          tenantId === 'vendor'
            ? [connection('gh', 'github', 'https://api.github.com', 'vendor'), connection('chat', 'slack', '', 'vendor')]
            : [connection('gitea', 'gitea', 'https://git.glasshouse.example/', 'company')],
      }),
    repositories: ({ connectionId }: { connectionId: string }) =>
      answer({
        items:
          connectionId === 'gh'
            ? [{ id: '1', name: 'learn', full_path: 'frontend/learn', clone_url: '', default_branch: 'develop' }]
            : [{ id: '2', name: 'core', full_path: 'glasshouse-labs/core', clone_url: '' }],
      }),
    publish: { fetch: publish },
    run: () =>
      answer({
        id: 'r1',
        state: 'succeeded',
        progress: null,
        summary: 'frontend/learn develop → glasshouse-labs/learn main',
        result: { commit: 'feedfacecafe0000', branch: 'main' },
        last_error: null,
      }),
  });
});

describe('Organization › Vendor snapshots', () => {
  it('lists what the organization published: source, company and repository, commit, who and how it went', async () => {
    render(<VendorSnapshotsScreen />);
    const row = await screen.findByText('frontend/learn@v1.3');
    const tr = row.closest('tr') as HTMLElement;
    await waitFor(() => expect(within(tr).getByText(/Constructor Labs/)).toBeTruthy());
    expect(within(tr).getByText('glasshouse/learn')).toBeTruthy();
    expect(within(tr).getByText(/0123456789ab/)).toBeTruthy();
    expect(within(tr).getByText('you')).toBeTruthy();
    expect(within(tr).getByText('status_succeeded')).toBeTruthy();
  });

  it('pages through more snapshots than one read answers', async () => {
    const asked: { offset?: number; limit?: number }[] = [];
    service.snapshots = (p: { offset?: number; limit?: number }) => {
      asked.push(p);
      const offset = p.offset ?? 0;
      const count = offset === 0 ? 50 : 3;
      return answer({
        items: Array.from({ length: count }, (_, i) => ({
          ...published,
          run_id: `r${offset + i}`,
          git_ref: `v${offset + i}`,
        })),
        total: 53,
      });
    };
    render(<VendorSnapshotsScreen />);
    expect(await screen.findByText('range {"from":1,"to":50,"total":53}')).toBeTruthy();
    expect(asked[0]).toMatchObject({ tenantId: 'vendor', offset: 0, limit: 50 });
    expect((screen.getByText('previous').closest('button') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText('next'));
    expect(await screen.findByText('range {"from":51,"to":53,"total":53}')).toBeTruthy();
    expect(asked[asked.length - 1]).toMatchObject({ offset: 50, limit: 50 });
    expect(document.querySelectorAll('[data-snapshot]')).toHaveLength(3);
    expect((screen.getByText('next').closest('button') as HTMLButtonElement).disabled).toBe(true);
  });

  it('says so when nothing was published, and asks for an organization when none is open', async () => {
    service.snapshots = () => answer({ items: [], total: 0 });
    const { unmount } = render(<VendorSnapshotsScreen />);
    expect(await screen.findByText('empty_title')).toBeTruthy();
    unmount();
    org.value = null;
    render(<VendorSnapshotsScreen />);
    expect(screen.getByText('no_org')).toBeTruthy();
  });

  it('publishes from this organization into the company, follows the run and links the repository', async () => {
    render(<VendorSnapshotsScreen />);
    fireEvent.click(await screen.findByText('publish'));

    // The only Git connection is picked; the repository is chosen from its list.
    fireEvent.click(await screen.findByText('frontend/learn', { selector: 'code' }));
    await waitFor(() => expect((screen.getByLabelText('ref') as HTMLInputElement).value).toBe('develop'));
    // The only other organization, its only Git connection, and the owner its repositories live under.
    await waitFor(() =>
      expect((screen.getByLabelText('target_repository') as HTMLInputElement).value).toBe('glasshouse-labs/learn')
    );
    expect((screen.getByLabelText('company') as HTMLInputElement).value).toBe('Constructor Labs');
    expect((screen.getByLabelText('label') as HTMLInputElement).value).toBe('Learn');

    fireEvent.click(screen.getByText('publish_submit'));
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    expect(publish.mock.calls[0][0]).toEqual({
      source: { connection_id: 'gh', tenant: 'vendor', repository: 'frontend/learn' },
      git_ref: 'develop',
      target: { connection_id: 'gitea', tenant: 'company', repository: 'glasshouse-labs/learn' },
      label: 'Learn',
      company: 'Constructor Labs',
      private: true,
    });

    expect(await screen.findByText(/feedfacecafe/)).toBeTruthy();
    const link = screen.getByText('open_repository') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://git.glasshouse.example/glasshouse-labs/learn');
  });

  it("shows why a snapshot failed, in the run's words", async () => {
    service.run = () => answer({ id: 'r1', state: 'failed', progress: 'publishing', result: null, last_error: 'push refused' });
    render(<VendorSnapshotsScreen />);
    fireEvent.click(await screen.findByText('publish'));
    fireEvent.click(await screen.findByText('frontend/learn', { selector: 'code' }));
    await waitFor(() =>
      expect((screen.getByLabelText('target_repository') as HTMLInputElement).value).toBe('glasshouse-labs/learn')
    );
    fireEvent.click(screen.getByText('publish_submit'));
    expect(await screen.findByText('failed {"reason":"push refused"}')).toBeTruthy();
  });
});
