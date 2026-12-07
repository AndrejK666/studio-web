/**
 * The dialog that adds or changes one key of a label vocabulary (ADR-0084 §1):
 * a live preview of its chips and ids, then what it means, its values (a
 * choice), how it looks and who may set it where.
 */

import React, { useId, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Lock, Plus, RotateCcw, X } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldDescription,
  FieldLabel,
  Input,
  RadioGroup,
  RadioGroupItem,
  Switch,
  Textarea,
  type PopoverContentProps,
} from '@gears-frontx/ui-kit';
import { useDomainTypes } from '../data/domain';
import { LabelBadge } from './LabelChips';
import { LABEL_TONES, keyFromName, type LabelEntry, type LabelNamespace } from './labels';
import { LABEL_ICONS, LabelIcon, isDrawnLabelIcon } from './labelIcons';
import { draftKey, draftProblems, labelDraft, type LabelDraft, type LabelDraftValue } from './labelDraft';
import { modelOf } from './runtime';
import type { useLabelText } from './labelText';
import styles from './Labels.module.css';

type Text = ReturnType<typeof useLabelText>['t'];

const KEY_PROBLEMS = new Set(['problem_key', 'problem_key_taken']);

export interface LabelEditorDialogProps {
  t: Text;
  orgId: string;
  namespace: LabelNamespace;
  entry: LabelEntry | null;
  taken: readonly string[];
  busy: boolean;
  error: string | null;
  container?: PopoverContentProps['container'];
  onSave: (draft: LabelDraft) => void;
  onCancel: () => void;
}

export function LabelEditorDialog({
  t,
  orgId,
  namespace,
  entry,
  taken,
  busy,
  error,
  container,
  onSave,
  onCancel,
}: LabelEditorDialogProps) {
  const isNew = entry === null;
  const [draft, setDraft] = useState<LabelDraft>(() => labelDraft(entry));
  // A new key follows the name until it is typed.
  const [keyTyped, setKeyTyped] = useState(!isNew);
  const issues = draftProblems(draft, { isNew, taken });
  const keyIssues = issues.filter((p) => KEY_PROBLEMS.has(p.key));
  const valueIssues = issues.filter((p) => p.key.startsWith('problem_value'));
  const footerIssues = issues.filter((p) => !KEY_PROBLEMS.has(p.key) && !p.key.startsWith('problem_value'));
  const set = (patch: Partial<LabelDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const ids = { name: useId(), key: useId(), description: useId(), privilege: useId() };

  const setName = (name: string) =>
    setDraft((d) => ({ ...d, name, ...(isNew && !keyTyped ? { key: keyFromName(name) } : {}) }));

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <DialogContent container={container} size="lg" closeLabel={t('close')} className={styles.editorDialog} data-label-editor>
        <DialogHeader className={styles.editorHeader}>
          <DialogTitle>{isNew ? t('editor_new') : t('editor_edit', { name: entry.name })}</DialogTitle>
        </DialogHeader>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault();
            if (issues.length === 0) onSave(draft);
          }}
        >
          <Preview t={t} draft={draft} namespace={namespace} />

          <section className={styles.section} aria-labelledby={`${ids.name}-meaning`}>
            <h3 id={`${ids.name}-meaning`} className={styles.sectionTitle}>
              {t('section_meaning')}
            </h3>
            <div className={styles.twoColumns}>
              <div className={styles.field}>
                <FieldLabel htmlFor={ids.name}>{t('field_name')}</FieldLabel>
                <Input id={ids.name} value={draft.name} onChange={(e) => setName(e.target.value)} data-label-name />
              </div>
              <div className={styles.field}>
                <FieldLabel htmlFor={ids.key}>{t('field_key')}</FieldLabel>
                <div className={styles.keyRow}>
                  <Input
                    id={ids.key}
                    className={isNew ? styles.mono : `${styles.mono} ${styles.locked}`}
                    value={isNew ? draft.key : entry.key}
                    readOnly={!isNew}
                    aria-invalid={keyIssues.length > 0 || undefined}
                    aria-describedby={`${ids.key}-hint`}
                    onChange={(e) => {
                      setKeyTyped(true);
                      set({ key: e.target.value });
                    }}
                    data-label-key-input
                  />
                  {isNew && keyTyped && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={t('key_reset')}
                      title={t('key_reset')}
                      onClick={() => {
                        setKeyTyped(false);
                        set({ key: keyFromName(draft.name) });
                      }}
                      data-label-key-reset
                      icon={<RotateCcw aria-hidden="true" />}
                    />
                  )}
                </div>
                {keyIssues.length > 0 ? (
                  <p id={`${ids.key}-hint`} className={styles.fieldError} role="alert">
                    {keyIssues.map((p) => t(p.key, p.params)).join(' ')}
                  </p>
                ) : (
                  <FieldDescription id={`${ids.key}-hint`} className={styles.hintRow}>
                    {!isNew && <Lock aria-hidden="true" size={12} />}
                    {isNew ? (keyTyped ? t('field_key_hint') : t('field_key_auto')) : t('field_key_locked')}
                  </FieldDescription>
                )}
              </div>
            </div>
            <div className={styles.field}>
              <FieldLabel htmlFor={ids.description}>{t('field_description')}</FieldLabel>
              <Textarea
                id={ids.description}
                value={draft.description}
                rows={2}
                onChange={(e) => set({ description: e.target.value })}
              />
            </div>
            <div className={styles.field}>
              <FieldLabel>{t('field_kind')}</FieldLabel>
              <ChoiceCards
                label={t('field_kind')}
                value={draft.kind}
                onChange={(kind) => set({ kind: kind === 'enum' ? 'enum' : 'flag' })}
                options={[
                  { value: 'flag', title: t('kind_flag'), about: t('kind_flag_about') },
                  { value: 'enum', title: t('kind_enum_option'), about: t('kind_enum_about') },
                ]}
                data-label-kind
              />
            </div>
          </section>

          {draft.kind === 'enum' && (
            <ValuesSection
              t={t}
              draft={draft}
              setDraft={setDraft}
              problems={valueIssues}
            />
          )}

          <section className={styles.section} aria-labelledby={`${ids.name}-look`}>
            <h3 id={`${ids.name}-look`} className={styles.sectionTitle}>
              {t('section_appearance')}
            </h3>
            <div className={styles.field}>
              <FieldLabel>{t('field_color')}</FieldLabel>
              <Swatches
                t={t}
                label={t('field_color')}
                value={draft.color}
                noneText={t('color_none')}
                onChange={(color) => set({ color })}
                data-label-color
              />
            </div>
            <div className={styles.field}>
              <FieldLabel>{t('field_icon')}</FieldLabel>
              <IconGrid t={t} value={draft.icon} onChange={(icon) => set({ icon })} />
            </div>
          </section>

          <section className={styles.section} aria-labelledby={`${ids.name}-rules`}>
            <h3 id={`${ids.name}-rules`} className={styles.sectionTitle}>
              {t('section_rules')}
            </h3>
            <AppliesTo t={t} orgId={orgId} value={draft.appliesTo} onChange={(appliesTo) => set({ appliesTo })} />
            <div className={styles.field}>
              <FieldLabel>{t('field_assign')}</FieldLabel>
              <ChoiceCards
                label={t('field_assign')}
                value={draft.assign}
                onChange={(assign) => set({ assign: assign === 'privilege' ? 'privilege' : 'members' })}
                options={[
                  { value: 'members', title: t('assign_option_members'), about: t('assign_members_about') },
                  { value: 'privilege', title: t('assign_option_privilege'), about: t('assign_privilege_about') },
                ]}
                data-label-assign
              />
              {draft.assign === 'privilege' && (
                <div className={styles.field}>
                  <FieldLabel htmlFor={ids.privilege}>{t('field_privilege')}</FieldLabel>
                  <Input
                    id={ids.privilege}
                    className={styles.mono}
                    value={draft.privilege}
                    placeholder="compliance.label"
                    onChange={(e) => set({ privilege: e.target.value })}
                    data-label-privilege
                  />
                  <FieldDescription>{t('field_privilege_hint')}</FieldDescription>
                </div>
              )}
            </div>
          </section>

          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <DialogFooter className={styles.editorFooter}>
            {footerIssues.length > 0 && (
              <div className={styles.saveBlocked} data-label-problems>
                <span>{t('save_needs')}</span>
                <ul>
                  {footerIssues.map((p, i) => (
                    <li key={`${p.key}:${i}`}>{t(p.key, p.params)}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className={styles.footerButtons}>
              <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={busy || issues.length > 0} data-label-save>
                {busy ? t('saving') : t('save')}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The chips the draft will draw, as LabelChips draws them, each with the id objects will carry. */
function Preview({ t, draft, namespace }: { t: Text; draft: LabelDraft; namespace: LabelNamespace }) {
  const key = draftKey(draft) || '…';
  const name = draft.name.trim() || t('preview_name');
  const description = draft.description.trim() || null;
  const icon = draft.icon.trim() || null;
  const rows =
    draft.kind === 'flag'
      ? [{ id: `${namespace}/${key}`, text: name, color: draft.color || null }]
      : draft.values.map((v) => ({
          id: `${namespace}/${key}=${v.value.trim() || '…'}`,
          text: `${name}: ${v.name.trim() || t('preview_value')}`,
          color: v.color || draft.color || null,
        }));
  return (
    <div className={styles.preview} aria-label={t('section_preview')} role="group" data-label-preview>
      <span className={styles.previewTitle}>{t('section_preview')}</span>
      {rows.length === 0 ? (
        <p className={styles.muted}>{t('preview_no_values')}</p>
      ) : (
        <ul className={styles.previewList}>
          {rows.map((row, i) => (
            <li key={`${row.id}:${i}`} className={styles.previewRow}>
              <LabelBadge chip={{ ...row, description, icon }} />
              <code className={styles.previewId} dir="ltr" data-label-preview-id>
                {row.id}
              </code>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Two or more options as cards with a title and a line of explanation; one is chosen. */
function ChoiceCards<V extends string>({
  label,
  value,
  onChange,
  options,
  ...rest
}: {
  label: string;
  value: V;
  onChange: (v: V) => void;
  options: { value: V; title: string; about: string }[];
} & Record<`data-${string}`, unknown>) {
  const base = useId();
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={(v) => onChange(v as V)}
      className={styles.cards}
      {...rest}
    >
      {options.map((o) => (
        <label key={o.value} className={styles.card} data-checked={o.value === value || undefined}>
          <RadioGroupItem value={o.value} aria-labelledby={`${base}-${o.value}`} aria-describedby={`${base}-${o.value}-about`} />
          <span className={styles.cardText}>
            <span id={`${base}-${o.value}`} className={styles.cardTitle}>
              {o.title}
            </span>
            <span id={`${base}-${o.value}-about`} className={styles.cardAbout}>
              {o.about}
            </span>
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}

/** Arrow keys move the choice along a row of radio buttons; in a right-to-left page left is forward. */
function onRadioKeys(e: React.KeyboardEvent<HTMLElement>) {
  const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'];
  if (!keys.includes(e.key)) return;
  const radios = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  const at = radios.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0 || radios.length === 0) return;
  const rtl = !!e.currentTarget.closest('[dir="rtl"]');
  const forward = e.key === 'ArrowDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight');
  const next = radios[(at + (forward ? 1 : radios.length - 1)) % radios.length];
  e.preventDefault();
  next.focus();
  next.click();
}

/** The colour tokens as round swatches; `''` is the neutral look (or, for a value, the label's colour). */
function Swatches({
  t,
  label,
  value,
  noneText,
  onChange,
  small,
  ...rest
}: {
  t: Text;
  label: string;
  value: string;
  noneText: string;
  onChange: (color: string) => void;
  small?: boolean;
} & Record<`data-${string}`, unknown>) {
  const options = ['', ...LABEL_TONES];
  const known = options.includes(value);
  return (
    <div role="radiogroup" aria-label={label} className={styles.swatches} onKeyDown={onRadioKeys} {...rest}>
      {options.map((tone, i) => {
        const checked = tone === value || (!known && i === 0);
        const name = tone ? t(`color_${tone}`) : noneText;
        return (
          <button
            key={tone || 'none'}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={name}
            title={name}
            tabIndex={checked ? 0 : -1}
            className={small ? `${styles.swatch} ${styles.swatchSmall}` : styles.swatch}
            data-tone={tone || 'none'}
            data-label-swatch={tone || 'none'}
            onClick={() => onChange(tone)}
          />
        );
      })}
    </div>
  );
}

/** The drawable icons as a grid, and none. */
function IconGrid({ t, value, onChange }: { t: Text; value: string; onChange: (icon: string) => void }) {
  const current = value.trim();
  const foreign = current && !isDrawnLabelIcon(current) ? current : null;
  const options = ['', ...LABEL_ICONS, ...(foreign ? [foreign] : [])];
  return (
    <>
      <div role="radiogroup" aria-label={t('field_icon')} className={styles.iconGrid} onKeyDown={onRadioKeys} data-label-icons>
        {options.map((icon) => {
          const checked = icon === current;
          const name = icon === '' ? t('field_icon_none') : icon.slice('lucide:'.length);
          return (
            <button
              key={icon || 'none'}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={name}
              title={name}
              tabIndex={checked ? 0 : -1}
              className={styles.iconCell}
              data-label-icon-option={icon || 'none'}
              onClick={() => onChange(icon)}
            >
              {icon === '' ? (
                <X aria-hidden="true" size={14} className={styles.iconNone} />
              ) : isDrawnLabelIcon(icon) ? (
                <LabelIcon icon={icon} size={16} />
              ) : (
                <span className={styles.iconForeign}>?</span>
              )}
            </button>
          );
        })}
      </div>
      {foreign && <FieldDescription>{t('field_icon_foreign', { icon: foreign })}</FieldDescription>}
    </>
  );
}

/** Every type, or the types chosen from the organization's model, by their names. */
function AppliesTo({
  t,
  orgId,
  value,
  onChange,
}: {
  t: Text;
  orgId: string;
  value: string[];
  onChange: (types: string[]) => void;
}) {
  const read = useDomainTypes(orgId);
  const types = useMemo(() => {
    if (!read.data) return [];
    return modelOf(read.data)
      .entities.map((e) => ({ id: e.id, name: e.name?.trim() || e.id }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [read.data]);
  const all = value.includes('*');
  // Turning "every type" off and on again keeps the types picked before.
  const [picked, setPicked] = useState<string[]>(all ? [] : value);
  const switchId = useId();
  const listed = new Set(types.map((x) => x.id));
  const chips = [...types, ...value.filter((v) => v !== '*' && !listed.has(v)).map((id) => ({ id, name: id }))];

  return (
    <div className={styles.field}>
      <FieldLabel>{t('field_applies')}</FieldLabel>
      <label className={styles.switchRow}>
        <Switch
          checked={all}
          aria-labelledby={switchId}
          onCheckedChange={(on) => {
            if (on) setPicked(value);
            onChange(on ? ['*'] : picked);
          }}
          data-label-applies-all
        />
        <span id={switchId}>{t('applies_all_toggle')}</span>
      </label>
      {!all && (
        <>
          <FieldDescription>{t('applies_pick')}</FieldDescription>
          {read.isLoading ? (
            <p className={styles.muted}>{t('applies_types_reading')}</p>
          ) : chips.length === 0 ? (
            <p className={styles.muted}>{t('applies_types_none')}</p>
          ) : (
            <div className={styles.typeChips} role="group" aria-label={t('field_applies')} data-label-applies>
              {chips.map((type) => {
                const on = value.includes(type.id);
                return (
                  <button
                    key={type.id}
                    type="button"
                    aria-pressed={on}
                    title={type.id}
                    className={styles.typeChip}
                    data-label-type={type.id}
                    onClick={() => onChange(on ? value.filter((v) => v !== type.id) : [...value, type.id])}
                  >
                    {type.name}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** A choice's values: each its name, key and colour, in order; and whether an object holds one or many. */
function ValuesSection({
  t,
  draft,
  setDraft,
  problems,
}: {
  t: Text;
  draft: LabelDraft;
  setDraft: React.Dispatch<React.SetStateAction<LabelDraft>>;
  problems: { key: string; params?: Record<string, string> }[];
}) {
  const headingId = useId();
  const exclusiveId = useId();
  const setValue = (i: number, patch: Partial<LabelDraftValue>) =>
    setDraft((d) => ({ ...d, values: d.values.map((v, j) => (j === i ? { ...v, ...patch } : v)) }));
  const move = (i: number, by: -1 | 1) =>
    setDraft((d) => {
      const values = [...d.values];
      const j = i + by;
      if (j < 0 || j >= values.length) return d;
      [values[i], values[j]] = [values[j], values[i]];
      return { ...d, values };
    });
  return (
    <section className={styles.section} aria-labelledby={headingId} data-label-values>
      <h3 id={headingId} className={styles.sectionTitle}>
        {t('section_values')}
      </h3>
      {draft.values.length > 0 && (
        <ol className={styles.values}>
          {draft.values.map((v, i) => {
            const shown = v.value || v.name || String(i + 1);
            return (
              <li key={i} className={styles.valueRow} data-label-value-row={i}>
                <Input
                  value={v.name}
                  aria-label={t('field_value_name')}
                  placeholder={t('field_value_name')}
                  onChange={(e) =>
                    setValue(i, {
                      name: e.target.value,
                      // A new value's key follows its name until it is typed.
                      ...(v.value === '' || v.value === keyFromName(v.name) ? { value: keyFromName(e.target.value) } : {}),
                    })
                  }
                  data-label-value-name
                />
                <Input
                  value={v.value}
                  className={styles.mono}
                  aria-label={t('field_value_key')}
                  placeholder={t('field_value_key')}
                  onChange={(e) => setValue(i, { value: e.target.value })}
                  data-label-value-key
                />
                <span className={styles.valueActions}>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={i === 0}
                    aria-label={t('value_up', { value: shown })}
                    title={t('value_up', { value: shown })}
                    onClick={() => move(i, -1)}
                    icon={<ArrowUp aria-hidden="true" />}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={i === draft.values.length - 1}
                    aria-label={t('value_down', { value: shown })}
                    title={t('value_down', { value: shown })}
                    onClick={() => move(i, 1)}
                    icon={<ArrowDown aria-hidden="true" />}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={t('value_remove', { value: shown })}
                    title={t('value_remove', { value: shown })}
                    onClick={() => setDraft((d) => ({ ...d, values: d.values.filter((_, j) => j !== i) }))}
                    icon={<X aria-hidden="true" />}
                  />
                </span>
                <Swatches
                  t={t}
                  small
                  label={t('value_color', { value: shown })}
                  value={v.color}
                  noneText={t('color_inherit')}
                  onChange={(color) => setValue(i, { color })}
                />
              </li>
            );
          })}
        </ol>
      )}
      {problems.length > 0 && (
        <p className={styles.fieldError}>{problems.map((p) => t(p.key, p.params)).join(' ')}</p>
      )}
      <div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setDraft((d) => ({ ...d, values: [...d.values, { value: '', name: '', color: '' }] }))}
          icon={<Plus aria-hidden="true" />}
          data-label-value-add
        >
          {t('value_add')}
        </Button>
      </div>
      <label className={styles.switchRow}>
        <Switch
          checked={draft.exclusive}
          aria-labelledby={exclusiveId}
          aria-describedby={`${exclusiveId}-about`}
          onCheckedChange={(on) => setDraft((d) => ({ ...d, exclusive: on }))}
          data-label-exclusive
        />
        <span className={styles.cardText}>
          <span id={exclusiveId}>{t('field_exclusive')}</span>
          <span id={`${exclusiveId}-about`} className={styles.cardAbout}>
            {t('field_exclusive_about')}
          </span>
        </span>
      </label>
    </section>
  );
}
