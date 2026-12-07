/**
 * Narrowing a list to the objects carrying labels (ADR-0084 §5, §7): the
 * labels chosen, each a chip that removes it, and a popover listing the
 * place's labels. The screen turns the choice into its query with
 * `withLabelWhere` (`{_labels: {_contains: [...]}}`: every label chosen).
 */

import React, { useMemo } from 'react';
import {
  Badge,
  Button,
  Checkbox,
  Popover,
  PopoverContent,
  PopoverTrigger,
  type PopoverContentProps,
} from '@gears-frontx/ui-kit';
import { appliesTo, labelChips, labelTone, type LabelEntry } from './labels';
import { useLabelText } from './labelText';
import styles from './Labels.module.css';

export interface LabelFilterProps {
  /** The place's vocabulary: `useLabelVocabulary(...)`. */
  vocabulary: { enabled: boolean | null; entries: readonly LabelEntry[]; index: ReadonlyMap<string, LabelEntry> };
  /** The label ids chosen. */
  value: readonly string[];
  onChange: (ids: string[]) => void;
  /** The listed type and its bases, to offer only the keys that apply to it; every key when absent. */
  chain?: readonly string[] | null;
  container?: PopoverContentProps['container'];
}

export const LabelFilter: React.FC<LabelFilterProps> = (props) =>
  props.vocabulary.enabled === true ? <Filter {...props} /> : null;

LabelFilter.displayName = 'LabelFilter';

const Filter: React.FC<LabelFilterProps> = ({ vocabulary, value, onChange, chain = null, container }) => {
  const { t } = useLabelText();
  const entries = useMemo(() => vocabulary.entries.filter((e) => appliesTo(e, chain)), [vocabulary.entries, chain]);
  const chosen = useMemo(() => labelChips(vocabulary.index, value), [vocabulary.index, value]);
  if (entries.length === 0 && value.length === 0) return null;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    <div className={styles.filter} data-label-filter>
      <Popover>
        <PopoverTrigger render={(props) => <Button {...props} size="sm" variant="outline" data-label-filter-open />}>
          {value.length ? t('filter_count', { count: value.length }) : t('filter_trigger')}
        </PopoverTrigger>
        <PopoverContent container={container} align="start">
          <div className={styles.panel}>
            <span className={styles.keyName}>{t('filter_title')}</span>
            {entries.map((entry) => (
              <fieldset key={entry.id} className={styles.key} data-label-key={entry.id}>
                {entry.kind === 'enum' && <legend className={styles.keyName}>{entry.name}</legend>}
                {(entry.kind === 'flag'
                  ? [{ id: entry.id, name: entry.name }]
                  : (entry.values ?? []).map((v) => ({ id: `${entry.id}=${v.value}`, name: v.name }))
                ).map((option) => (
                  <label key={option.id} className={styles.option} data-label-option={option.id}>
                    <Checkbox
                      checked={value.includes(option.id)}
                      onCheckedChange={() => toggle(option.id)}
                    />
                    {option.name}
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      {chosen.map((chip) => (
        <Badge key={chip.id} size="xs" variant={labelTone(chip.color)} data-label-filter-chosen={chip.id}>
          <button
            type="button"
            className={styles.removable}
            aria-label={t('filter_remove', { label: chip.text })}
            onClick={() => toggle(chip.id)}
          >
            {chip.text} ✕
          </button>
        </Badge>
      ))}
      {value.length > 0 && (
        <Button size="sm" variant="ghost" onClick={() => onChange([])} data-label-filter-clear>
          {t('filter_clear')}
        </Button>
      )}
    </div>
  );
};
