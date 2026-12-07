/**
 * An object's labels as chips (ADR-0084 §2, §7): each its short name, in its
 * colour token's tone, and its vocabulary only when another label on the
 * screen shares its key. A label the place does not see (a deleted key, a
 * value no longer listed, another project's) shows nowhere.
 */

import React, { useMemo } from 'react';
import { Badge } from '@gears-frontx/ui-kit';
import { labelChips, labelTone, type LabelEntry } from './labels';
import { useLabelText } from './labelText';
import styles from './Labels.module.css';

export interface LabelChipsProps {
  /** The place's vocabulary: `useLabelVocabulary(...)`. */
  vocabulary: { enabled: boolean | null; index: ReadonlyMap<string, LabelEntry> };
  /** The object's label ids (`_labels`). */
  ids: readonly string[];
  /** Every label id on the screen (a table's rows), for the source rule; the object's own by default. */
  onScreen?: readonly string[];
  className?: string;
}

export const LabelChips: React.FC<LabelChipsProps> = (props) =>
  // Off, nothing is drawn and nothing (not even the dictionary) is read.
  props.vocabulary.enabled === true && props.ids.length > 0 ? <Chips {...props} /> : null;

LabelChips.displayName = 'LabelChips';

const Chips: React.FC<LabelChipsProps> = ({ vocabulary, ids, onScreen, className }) => {
  const { t } = useLabelText();
  const chips = useMemo(() => labelChips(vocabulary.index, ids, onScreen ?? ids), [vocabulary.index, ids, onScreen]);
  if (chips.length === 0) return null;
  return (
    <span className={className ? `${styles.chips} ${className}` : styles.chips} data-label-chips>
      {chips.map((chip) => (
        <Badge
          key={chip.id}
          size="xs"
          variant={labelTone(chip.color)}
          title={chip.description ? `${chip.id} · ${chip.description}` : chip.id}
          data-label={chip.id}
        >
          {chip.text}
          {chip.source && (
            <span className={styles.source} data-label-source={chip.source}>
              {chip.source === 'org' || chip.source === 'project' ? t(`source_${chip.source}`) : chip.source}
            </span>
          )}
        </Badge>
      ))}
    </span>
  );
};
