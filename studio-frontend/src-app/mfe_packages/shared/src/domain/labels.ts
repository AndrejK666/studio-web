/**
 * Labels on domain objects (ADR-0084), the part with no React: the vocabulary
 * a place sees (`GET /studio-domain-model/v1/labels`), what a chip says, which
 * labels a picker offers for an object's type, the `label` operations of
 * `POST /mutate` and the `_labels` filter of `POST /query`.
 *
 * A label id is `<namespace>/<key>[=<value>]` (`org/audit`, `org/client=acme`,
 * `project/blocked-by-vendor`); an object carries its ids in `_labels`.
 */

import type { DomainOperation } from './domainQuery';
import { ancestorsOf, type DomainModel } from './runtime';

/** The system field an object's labels are in. */
export const LABELS_FIELD = '_labels';
/** Who set each label, when and from where. */
export const LABEL_META_FIELD = '_label_meta';

/** One value of an enum label. */
export interface LabelValue {
  value: string;
  name: string;
  description?: string;
  /** A theme token name (`danger`), never a hex value. */
  color?: string;
  /** `lucide:<name>`. */
  icon?: string;
}

/** One key of a vocabulary, as `GET /labels` lists it. */
export interface LabelEntry {
  /** `<namespace>/<key>`: what an object carries (with `=<value>` for an enum). */
  id: string;
  namespace: string;
  key: string;
  /** The vocabulary it comes from: `org`, `project` (a kit's in phase 2). */
  source: string;
  level: 'organization' | 'project';
  project_id: string | null;
  state: string;
  name: string;
  description?: string | null;
  kind: 'flag' | 'enum';
  exclusive?: boolean;
  values?: LabelValue[];
  color?: string | null;
  icon?: string | null;
  /** Type names, subtypes included, or `*`. */
  applies_to?: string[];
  /** `members` or `privilege:<name>`. */
  assign?: string;
  updated_by?: string | null;
  updated_at?: string | null;
}

/** `GET /studio-domain-model/v1/labels`. */
export interface LabelsResponse {
  items: LabelEntry[];
  total: number;
  can_manage_organization: boolean;
  can_manage_project?: boolean | null;
}

/** What `PUT /labels/{namespace}/{key}` takes. */
export interface LabelDefinition {
  name: string;
  kind: 'flag' | 'enum';
  description?: string;
  exclusive?: boolean;
  values?: LabelValue[];
  color?: string;
  icon?: string;
  applies_to?: string[];
  assign?: string;
}

/** The vocabularies a person keeps: the organization's and a project's own. */
export type LabelNamespace = 'org' | 'project';

/** A label id, read. */
export interface LabelRef {
  namespace: string;
  key: string;
  value: string | null;
  /** `<namespace>/<key>`: the vocabulary entry's id. */
  keyId: string;
}

/** `org/client=acme` → `{namespace: 'org', key: 'client', value: 'acme'}`; null for what is not an id. */
export function parseLabelId(id: string): LabelRef | null {
  const slash = id.indexOf('/');
  if (slash <= 0) return null;
  const namespace = id.slice(0, slash);
  const rest = id.slice(slash + 1);
  const eq = rest.indexOf('=');
  const key = eq < 0 ? rest : rest.slice(0, eq);
  if (!key) return null;
  const value = eq < 0 ? null : rest.slice(eq + 1);
  return { namespace, key, value: value || null, keyId: `${namespace}/${key}` };
}

/** The labels an object's payload carries. */
export function labelsOf(value: Record<string, unknown> | null | undefined): string[] {
  const raw = value?.[LABELS_FIELD];
  return Array.isArray(raw) ? raw.filter((l): l is string => typeof l === 'string') : [];
}

/** The vocabulary by entry id, for lookups. */
export function vocabularyIndex(entries: readonly LabelEntry[]): Map<string, LabelEntry> {
  return new Map(entries.filter((e) => e.state === 'active' || !e.state).map((e) => [e.id, e]));
}

/** One label as a chip shows it. */
export interface LabelChip {
  id: string;
  /** The short name: the key's name, with the value's (`Client: Acme`). */
  text: string;
  /** The vocabulary it comes from, shown only when another chip on screen shares its key. */
  source: string | null;
  /** A theme token name, or null for the neutral look. */
  color: string | null;
  description: string | null;
  /** `lucide:<name>`: the value's, else the key's; null for none. */
  icon: string | null;
}

/** A label id as a chip, or null for one the place does not see (deleted, a kit's dormant, another project's). */
export function resolveLabel(index: ReadonlyMap<string, LabelEntry>, id: string): Omit<LabelChip, 'source'> | null {
  const ref = parseLabelId(id);
  if (!ref) return null;
  const entry = index.get(ref.keyId);
  if (!entry) return null;
  if (entry.kind === 'flag') {
    if (ref.value !== null) return null;
    return {
      id,
      text: entry.name,
      color: entry.color ?? null,
      description: entry.description ?? null,
      icon: entry.icon ?? null,
    };
  }
  const value = (entry.values ?? []).find((v) => v.value === ref.value);
  if (!value) return null;
  return {
    id,
    text: `${entry.name}: ${value.name}`,
    color: value.color ?? entry.color ?? null,
    description: value.description ?? entry.description ?? null,
    icon: value.icon ?? entry.icon ?? null,
  };
}

/**
 * The chips of `ids`, in the vocabulary's order. A chip names its source only
 * when two labels on the screen (`onScreen`, by default `ids` themselves)
 * share a key from different vocabularies: `org/pii` beside `project/pii`.
 */
export function labelChips(
  index: ReadonlyMap<string, LabelEntry>,
  ids: readonly string[],
  onScreen: readonly string[] = ids
): LabelChip[] {
  const sources = new Map<string, Set<string>>();
  for (const id of onScreen) {
    const ref = parseLabelId(id);
    if (!ref || !index.has(ref.keyId)) continue;
    const set = sources.get(ref.key) ?? new Set<string>();
    set.add(ref.namespace);
    sources.set(ref.key, set);
  }
  const order = [...index.keys()];
  const rank = (id: string) => {
    const at = order.indexOf(parseLabelId(id)?.keyId ?? '');
    return at < 0 ? order.length : at;
  };
  return [...new Set(ids)]
    .map((id) => {
      const chip = resolveLabel(index, id);
      if (!chip) return null;
      const ref = parseLabelId(id)!;
      const shared = (sources.get(ref.key)?.size ?? 0) > 1;
      return { ...chip, source: shared ? ref.namespace : null };
    })
    .filter((c): c is LabelChip => c !== null)
    .sort((a, b) => rank(a.id) - rank(b.id));
}

/** The ui-kit Badge tones a label's colour token draws as; any other token is the neutral look. */
export const LABEL_TONES = ['info', 'success', 'warning', 'danger', 'accent', 'category', 'secondary'] as const;
export type LabelTone = (typeof LABEL_TONES)[number] | 'outline';

/** The Badge variant a colour token draws as. */
export function labelTone(color: string | null | undefined): LabelTone {
  if (color === 'destructive' || color === 'error') return 'danger';
  if (color === 'muted' || color === 'neutral') return 'secondary';
  if (color === 'primary') return 'accent';
  return (LABEL_TONES as readonly string[]).includes(color ?? '') ? (color as LabelTone) : 'outline';
}

/** The type and every base it extends, the type's own name first; null when the model does not know it. */
export function typeChain(model: DomainModel | null | undefined, type: string | null | undefined): string[] | null {
  if (!model || !type || !model.byId.has(type)) return null;
  return ancestorsOf(model, type);
}

/** Whether a key may be set on an object of the type `chain` names (null: unknown, so offered). */
export function appliesTo(entry: LabelEntry, chain: readonly string[] | null): boolean {
  const to = entry.applies_to ?? ['*'];
  if (to.length === 0 || to.includes('*') || chain === null) return true;
  return to.some((t) => chain.includes(t));
}

/** Each label id a key offers: the key for a flag, one per value for an enum. */
export function optionIds(entry: LabelEntry): string[] {
  return entry.kind === 'flag' ? [entry.id] : (entry.values ?? []).map((v) => `${entry.id}=${v.value}`);
}

/** A picker's state of one option across the objects it labels. */
export type OptionState = 'on' | 'off' | 'mixed';

/** Where every option stands across `objects`: on all of them, on none, or on some. */
export function optionStates(
  entries: readonly LabelEntry[],
  objects: readonly { labels: readonly string[] }[]
): Map<string, OptionState> {
  const out = new Map<string, OptionState>();
  for (const entry of entries) {
    for (const id of optionIds(entry)) {
      const carrying = objects.filter((o) => o.labels.includes(id)).length;
      out.set(id, carrying === 0 ? 'off' : carrying === objects.length ? 'on' : 'mixed');
    }
  }
  return out;
}

/**
 * The states after one option is chosen. A flag or a value of a non-exclusive
 * enum turns on (or off when it was on); a value of an exclusive enum turns on
 * and every other value of the key off; `null` as the value of an exclusive
 * key turns every value off.
 */
export function chooseOption(
  states: ReadonlyMap<string, OptionState>,
  entry: LabelEntry,
  id: string | null
): Map<string, OptionState> {
  const next = new Map(states);
  if (entry.kind === 'enum' && entry.exclusive) {
    for (const other of optionIds(entry)) next.set(other, other === id ? 'on' : 'off');
    return next;
  }
  if (id === null) return next;
  next.set(id, states.get(id) === 'on' ? 'off' : 'on');
  return next;
}

/** What the person changed: the ids to add to every object and to remove from every object. */
export function labelChanges(
  before: ReadonlyMap<string, OptionState>,
  after: ReadonlyMap<string, OptionState>
): { add: string[]; remove: string[] } {
  const add: string[] = [];
  const remove: string[] = [];
  for (const [id, state] of after) {
    const was = before.get(id) ?? 'off';
    if (state === was) continue;
    if (state === 'on') add.push(id);
    else if (state === 'off') remove.push(id);
  }
  return { add, remove };
}

/** One `label` operation per object, the same change on each: the body of one `POST /mutate`. */
export function labelOperations(
  objectIds: readonly string[],
  change: { add: readonly string[]; remove: readonly string[] }
): DomainOperation[] {
  if (change.add.length === 0 && change.remove.length === 0) return [];
  return objectIds.map((id) => ({
    op: 'label' as const,
    id,
    ...(change.add.length ? { add: [...change.add] } : {}),
    ...(change.remove.length ? { remove: [...change.remove] } : {}),
  }));
}

/** The labels `objectId` carries after a `POST /mutate` of label operations, as its answer says; null when it does not say. */
export function labelsAfter(result: unknown, objectId: string): string[] | null {
  const results = (result as { results?: unknown } | null | undefined)?.results;
  if (!Array.isArray(results)) return null;
  for (const r of results as { op?: unknown; id?: unknown; labels?: unknown }[]) {
    if (r?.op === 'label' && r.id === objectId && Array.isArray(r.labels)) {
      return r.labels.filter((l): l is string => typeof l === 'string');
    }
  }
  return null;
}

/** The `where` clause asking for objects carrying every label of `ids`; undefined for none. */
export function labelWhere(ids: readonly string[]): Record<string, unknown> | undefined {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return undefined;
  return { [LABELS_FIELD]: { _contains: unique.length === 1 ? unique[0] : unique } };
}

/** `where` narrowed to objects carrying every label of `ids`. */
export function withLabelWhere(
  where: Record<string, unknown> | undefined,
  ids: readonly string[]
): Record<string, unknown> | undefined {
  const labels = labelWhere(ids);
  if (!labels) return where;
  return where ? { _and: [where, labels] } : labels;
}

/** A key or a value as the backend admits it: lower-case letters and digits, then `.`, `_`, `-`, at most 64. */
export const LABEL_TOKEN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** A name made into a key: `Blocked by vendor` → `blocked-by-vendor`. */
export function keyFromName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '')
    .slice(0, 64);
}

/** The refusals the label routes and writes answer with, and the dictionary key each reads as. */
export const LABEL_REFUSALS: Readonly<Record<string, string>> = {
  DOMAIN_LABELS_OFF: 'error_off',
  DOMAIN_LABELS_MANAGE_REQUIRED: 'error_manage',
  DOMAIN_LABEL_PRIVILEGE_REQUIRED: 'error_privilege',
  DOMAIN_LABEL_VOCABULARY_ONLY: 'error_vocabulary_only',
};
