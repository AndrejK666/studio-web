/**
 * The ref "Build in <environment>" takes: the repository's branches as the
 * server's checkout last fetched them (`GET /project-build/refs`), newest
 * first, the one proposed -- the branch last pushed from the IDE, else the
 * base -- and whatever else is typed (a tag, a commit).
 */

import type { BuildRefs } from '../api/types';

export interface RefOption {
  name: string;
  /** Its tip, seven characters. */
  shortSha: string;
  committedAt: string | null;
  subject: string | null;
  /** The branch a build takes when none is named. */
  base: boolean;
}

/** The branches to pick from, newest first as the server read them; the base among them even before any sync. */
export function refOptions(refs: BuildRefs | null): RefOption[] {
  if (!refs) return [];
  const options: RefOption[] = refs.branches.map((b) => ({
    name: b.name,
    shortSha: b.commit.slice(0, 7),
    committedAt: b.committed_at ?? null,
    subject: b.subject ?? null,
    base: b.name === refs.base_branch,
  }));
  if (refs.base_branch && !options.some((o) => o.base)) {
    options.push({ name: refs.base_branch, shortSha: '', committedAt: null, subject: null, base: true });
  }
  return options;
}

/** The ref the picker opens on: the server's proposal, else the base; empty when nothing was read. */
export function initialRef(refs: BuildRefs | null): string {
  return refs?.suggested?.trim() || refs?.base_branch || '';
}

/**
 * Whether `text` can name a ref as the build request takes one: letters,
 * digits, `.`, `-`, `_` and `/`, at most 200, not starting with `-`. Empty is
 * fine: it means the base.
 */
export function refError(text: string): 'invalid' | null {
  const r = text.trim();
  if (!r) return null;
  return r.length > 200 || r.startsWith('-') || !/^[A-Za-z0-9._/-]+$/.test(r) ? 'invalid' : null;
}

/**
 * What the build request names as `ref`: nothing for the base branch (the
 * server then builds what it would without the picker -- a saved product
 * branch, a protected environment's pin), else the ref typed or picked.
 */
export function refToSend(chosen: string, refs: BuildRefs | null): string | undefined {
  const r = chosen.trim();
  if (!r || refError(r)) return undefined;
  if (refs && r === refs.base_branch) return undefined;
  return r;
}
