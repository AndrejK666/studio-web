/**
 * Setting labels on one object or several at once (ADR-0084 §4, §7): a
 * popover with the keys the place sees that apply to every chosen object's
 * type (subtypes included), a checkbox per flag and per value of an enum, a
 * radio per value of an exclusive enum. What changed is applied to every
 * object in one `POST /mutate` of `label` operations: a label on some of them
 * stays as it is on each until it is ticked (on all) or cleared (off all).
 */

import React, { useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
  type PopoverContentProps,
} from '@gears-frontx/ui-kit';
import type { DomainModel } from './runtime';
import {
  appliesTo,
  chooseOption,
  labelChanges,
  optionIds,
  optionStates,
  typeChain,
  type LabelEntry,
  type OptionState,
} from './labels';
import { applyLabels } from './useLabelVocabulary';
import { labelErrorText, useLabelText } from './labelText';
import styles from './Labels.module.css';

/** An object the picker labels: its id, the labels it carries, and its type when known. */
export interface LabelTarget {
  id: string;
  labels: readonly string[];
  type?: string | null;
}

/** How the picker writes: `applyLabels` by default. */
export type LabelApply = (
  objectIds: readonly string[],
  change: { add: readonly string[]; remove: readonly string[] }
) => Promise<unknown>;

export interface LabelPickerBodyProps {
  /** The place's vocabulary: `useLabelVocabulary(...)`. */
  vocabulary: { enabled: boolean | null; entries: readonly LabelEntry[] };
  objects: readonly LabelTarget[];
  /** The organization's model, for `applies_to` over subtypes; without it every key is offered. */
  model?: DomainModel | null;
  apply: LabelApply;
  /** After the write was accepted, with what it answered (`labelsAfter` reads an object's labels from it). */
  onApplied?: (result: unknown) => void;
  /** Closes the popover. */
  onDone?: () => void;
}

/** The picker's content, without the popover: what the tests drive. */
export const LabelPickerBody: React.FC<LabelPickerBodyProps> = ({ vocabulary, objects, model, apply, onApplied, onDone }) => {
  const { t } = useLabelText();
  const chains = useMemo(() => objects.map((o) => typeChain(model, o.type)), [objects, model]);
  const entries = useMemo(
    () => vocabulary.entries.filter((e) => chains.every((chain) => appliesTo(e, chain))),
    [vocabulary.entries, chains]
  );
  const before = useMemo(() => optionStates(entries, objects), [entries, objects]);
  const [states, setStates] = useState(before);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = labelChanges(before, states);
  const changed = change.add.length + change.remove.length > 0;

  const choose = (entry: LabelEntry, id: string | null) => setStates((s) => chooseOption(s, entry, id));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await apply(
        objects.map((o) => o.id),
        change
      );
      onApplied?.(result);
      onDone?.();
    } catch (e) {
      setError(labelErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  if (vocabulary.entries.length === 0) {
    return <p className={styles.muted}>{t('picker_empty_vocabulary')}</p>;
  }
  if (entries.length === 0) {
    return <p className={styles.muted}>{t('picker_none_apply')}</p>;
  }
  const mark = (state: OptionState | undefined) =>
    state === 'mixed' ? <span className={styles.mixed}>· {t('picker_mixed')}</span> : null;

  return (
    <div className={styles.panel} data-label-picker>
      {entries.map((entry) => {
        if (entry.kind === 'flag') {
          const state = states.get(entry.id);
          return (
            <label key={entry.id} className={styles.option} data-label-option={entry.id} title={entry.description ?? entry.id}>
              <Checkbox
                checked={state === 'on'}
                indeterminate={state === 'mixed'}
                onCheckedChange={() => choose(entry, entry.id)}
                disabled={busy}
              />
              {entry.name}
              {mark(state)}
            </label>
          );
        }
        const values = entry.values ?? [];
        if (entry.exclusive) {
          const on = optionIds(entry).find((id) => states.get(id) === 'on') ?? '';
          const anyMixed = optionIds(entry).some((id) => states.get(id) === 'mixed');
          return (
            <fieldset key={entry.id} className={styles.key} data-label-key={entry.id}>
              <legend className={styles.keyName}>{entry.name}</legend>
              <RadioGroup
                value={anyMixed && !on ? null : on}
                onValueChange={(v) => choose(entry, typeof v === 'string' && v ? v : null)}
                aria-label={entry.name}
                disabled={busy}
              >
                {values.map((v) => {
                  const id = `${entry.id}=${v.value}`;
                  return (
                    <label key={id} className={styles.option} data-label-option={id}>
                      <RadioGroupItem value={id} />
                      {v.name}
                      {mark(states.get(id))}
                    </label>
                  );
                })}
                <label className={styles.option} data-label-option={`${entry.id}=`}>
                  <RadioGroupItem value="" />
                  {t('picker_none_value')}
                </label>
              </RadioGroup>
            </fieldset>
          );
        }
        return (
          <fieldset key={entry.id} className={styles.key} data-label-key={entry.id}>
            <legend className={styles.keyName}>{entry.name}</legend>
            {values.map((v) => {
              const id = `${entry.id}=${v.value}`;
              const state = states.get(id);
              return (
                <label key={id} className={styles.option} data-label-option={id}>
                  <Checkbox
                    checked={state === 'on'}
                    indeterminate={state === 'mixed'}
                    onCheckedChange={() => choose(entry, id)}
                    disabled={busy}
                  />
                  {v.name}
                  {mark(state)}
                </label>
              );
            })}
          </fieldset>
        );
      })}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.actions}>
        {onDone && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={onDone}>
            {t('cancel')}
          </Button>
        )}
        <Button size="sm" disabled={busy || !changed} onClick={() => void submit()} data-label-apply>
          {busy ? t('picker_applying') : t('picker_apply')}
        </Button>
      </div>
    </div>
  );
};

LabelPickerBody.displayName = 'LabelPickerBody';

export interface LabelPickerProps extends Omit<LabelPickerBodyProps, 'apply' | 'onDone'> {
  /** The organization the objects are in. */
  orgId: string;
  /** Where the popover portals to: the MFE's themed container. */
  container?: PopoverContentProps['container'];
  /** How the labels are written; `POST /mutate` by default. */
  apply?: LabelApply;
  disabled?: boolean;
}

/** The picker behind a button; nothing where the edition does not use labels. */
export const LabelPicker: React.FC<LabelPickerProps> = (props) =>
  props.vocabulary.enabled === true ? <Picker {...props} /> : null;

LabelPicker.displayName = 'LabelPicker';

const Picker: React.FC<LabelPickerProps> = ({ orgId, container, apply, disabled, ...body }) => {
  const { t } = useLabelText();
  const [open, setOpen] = useState(false);
  const write: LabelApply = apply ?? ((ids, change) => applyLabels(orgId, ids, change));
  const many = body.objects.length > 1;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled || body.objects.length === 0}
        render={(props) => <Button {...props} size="sm" variant="outline" data-label-picker-open />}
      >
        {many ? t('picker_trigger_count', { count: body.objects.length }) : t('picker_trigger')}
      </PopoverTrigger>
      <PopoverContent container={container} align="start">
        {open && (
          // A fresh body per opening: it starts from the objects' labels as they are now.
          <LabelPickerBody {...body} apply={write} onDone={() => setOpen(false)} />
        )}
      </PopoverContent>
    </Popover>
  );
};
