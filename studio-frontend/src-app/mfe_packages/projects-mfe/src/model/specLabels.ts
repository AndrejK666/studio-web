/**
 * Labels on a project's spec documents (ADR-0084 §3.1): the same vocabularies
 * as domain objects, checked as the core type `document`.
 */
import { appliesTo, type LabelEntry } from '@constructor-studio/mfe-shared';

/**
 * The core type a spec document is labelled as, and the bases it extends in
 * the core model (`ontology.core.json`): a label applies to documents when its
 * `applies_to` names one of these, or `*`. The server checks the same chain.
 */
export const DOCUMENT_TYPE_CHAIN: readonly string[] = [
  'document',
  'managed-object',
  'node',
  'entity',
  'system-object',
];

/** The vocabulary's keys that may be set on a document. */
export function documentLabelEntries(entries: readonly LabelEntry[]): LabelEntry[] {
  return entries.filter((entry) => appliesTo(entry, DOCUMENT_TYPE_CHAIN));
}
