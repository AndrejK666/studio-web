import { describe, expect, it } from 'vitest';
import type { BuildRefs } from '../api/types';
import { initialRef, refError, refOptions, refToSend } from './build-ref';

const refs = (over: Partial<BuildRefs> = {}): BuildRefs => ({
  repository: 'acme/shop',
  base_branch: 'main',
  suggested: 'feature/form',
  synced: true,
  total: 2,
  items: [
    { name: 'feature/form', commit: 'abcdef1234567890', committed_at: '2026-12-02T10:00:00Z', subject: 'Fix the form' },
    { name: 'main', commit: '1234567abcdef', committed_at: '2026-12-01T10:00:00Z', subject: null },
  ],
  ...over,
});

describe('build ref', () => {
  it('lists the branches newest first with their short commits and marks the base', () => {
    const options = refOptions(refs());
    expect(options.map((o) => o.name)).toEqual(['feature/form', 'main']);
    expect(options[0]).toMatchObject({ shortSha: 'abcdef1', subject: 'Fix the form', base: false });
    expect(options[1].base).toBe(true);
  });

  it('offers the base branch when the checkout was never synced', () => {
    const options = refOptions(refs({ synced: false, items: [], total: 0, suggested: 'main' }));
    expect(options).toEqual([{ name: 'main', shortSha: '', committedAt: null, subject: null, base: true }]);
    expect(refOptions(null)).toEqual([]);
  });

  it('opens on the branch last pushed, else the base', () => {
    expect(initialRef(refs())).toBe('feature/form');
    expect(initialRef(refs({ suggested: '' }))).toBe('main');
    expect(initialRef(null)).toBe('');
  });

  it('sends no ref for the base branch, so the server builds what it would without the picker', () => {
    expect(refToSend('main', refs())).toBeUndefined();
    expect(refToSend('  ', refs())).toBeUndefined();
    expect(refToSend('feature/form', refs())).toBe('feature/form');
    // A tag or a commit typed in.
    expect(refToSend(' v1.2.0 ', refs())).toBe('v1.2.0');
    expect(refToSend('ea964f9', null)).toBe('ea964f9');
  });

  it('refuses what the build request would refuse', () => {
    expect(refError('feature/x')).toBeNull();
    expect(refError('')).toBeNull();
    expect(refError('-x')).toBe('invalid');
    expect(refError('a b')).toBe('invalid');
    expect(refError('a~1')).toBe('invalid');
    expect(refError('x'.repeat(201))).toBe('invalid');
    expect(refToSend('a b', refs())).toBeUndefined();
  });
});
