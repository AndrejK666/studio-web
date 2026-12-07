/**
 * A vocabulary key as its editor holds it, and what `PUT /labels/{namespace}/{key}`
 * takes from it; the checks are the backend's (`LabelDef::check`), so a
 * definition it would refuse is said in the form before it is sent.
 */

import { LABEL_TOKEN, keyFromName, type LabelDefinition, type LabelEntry } from './labels';

export interface LabelDraftValue {
  value: string;
  name: string;
  color: string;
}

export interface LabelDraft {
  key: string;
  name: string;
  description: string;
  kind: 'flag' | 'enum';
  exclusive: boolean;
  values: LabelDraftValue[];
  color: string;
  icon: string;
  /** Type names (subtypes included), or `['*']` for every type. */
  appliesTo: string[];
  assign: 'members' | 'privilege';
  privilege: string;
}

/** One thing that stops a draft being saved: a message key and its values. */
export interface LabelDraftProblem {
  key: string;
  params?: Record<string, string>;
}

const PRIVILEGE = /^[a-z0-9][a-z0-9._-]{0,63}\.[a-z0-9][a-z0-9_-]{0,63}$/;
const ICON = /^lucide:[a-z0-9][a-z0-9._-]{0,63}$/;

/** A new key, or `entry` to change. */
export function labelDraft(entry?: LabelEntry | null): LabelDraft {
  if (!entry) {
    return {
      key: '',
      name: '',
      description: '',
      kind: 'flag',
      exclusive: false,
      values: [],
      color: '',
      icon: '',
      appliesTo: ['*'],
      assign: 'members',
      privilege: '',
    };
  }
  const privilege = entry.assign?.startsWith('privilege:') ? entry.assign.slice('privilege:'.length) : '';
  return {
    key: entry.key,
    name: entry.name,
    description: entry.description ?? '',
    kind: entry.kind,
    exclusive: !!entry.exclusive,
    values: (entry.values ?? []).map((v) => ({ value: v.value, name: v.name, color: v.color ?? '' })),
    color: entry.color ?? '',
    icon: entry.icon ?? '',
    appliesTo: entry.applies_to?.length ? [...entry.applies_to] : ['*'],
    assign: privilege ? 'privilege' : 'members',
    privilege,
  };
}

/** The key a new draft is saved under: as typed, else made from its name. */
export function draftKey(draft: LabelDraft): string {
  return draft.key.trim() || keyFromName(draft.name);
}

function typesOf(draft: LabelDraft): string[] {
  if (draft.appliesTo.includes('*')) return ['*'];
  return [...new Set(draft.appliesTo.map((s) => s.trim()).filter(Boolean))];
}

/** What is wrong with a draft; `taken` are the keys the vocabulary has (a new key must not be one). */
export function draftProblems(draft: LabelDraft, { isNew, taken }: { isNew: boolean; taken: readonly string[] }): LabelDraftProblem[] {
  const out: LabelDraftProblem[] = [];
  if (!draft.name.trim()) out.push({ key: 'problem_name' });
  const key = draftKey(draft);
  if (isNew && draft.name.trim()) {
    if (!LABEL_TOKEN.test(key)) out.push({ key: 'problem_key' });
    else if (taken.includes(key)) out.push({ key: 'problem_key_taken', params: { key } });
  }
  if (draft.kind === 'enum') {
    if (draft.values.length === 0) out.push({ key: 'problem_values' });
    const seen = new Set<string>();
    for (const v of draft.values) {
      const value = v.value.trim();
      if (!LABEL_TOKEN.test(value)) out.push({ key: 'problem_value_key', params: { value } });
      else if (seen.has(value)) out.push({ key: 'problem_value_twice', params: { value } });
      seen.add(value);
      if (!v.name.trim()) out.push({ key: 'problem_value_name', params: { value } });
    }
  }
  if (draft.icon.trim() && !ICON.test(draft.icon.trim())) out.push({ key: 'problem_icon' });
  if (typesOf(draft).length === 0) out.push({ key: 'problem_applies' });
  if (draft.assign === 'privilege' && !PRIVILEGE.test(draft.privilege.trim())) out.push({ key: 'problem_privilege' });
  return out;
}

/** The body of `PUT /labels/{namespace}/{key}`. */
export function draftDefinition(draft: LabelDraft): LabelDefinition {
  const def: LabelDefinition = {
    name: draft.name.trim(),
    kind: draft.kind,
    applies_to: typesOf(draft),
    assign: draft.assign === 'privilege' ? `privilege:${draft.privilege.trim()}` : 'members',
  };
  const description = draft.description.trim();
  if (description) def.description = description;
  if (draft.color) def.color = draft.color;
  if (draft.icon.trim()) def.icon = draft.icon.trim();
  if (draft.kind === 'enum') {
    def.exclusive = draft.exclusive;
    def.values = draft.values.map((v) => ({
      value: v.value.trim(),
      name: v.name.trim(),
      ...(v.color ? { color: v.color } : {}),
    }));
  }
  return def;
}
