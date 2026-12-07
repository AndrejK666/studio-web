/**
 * A label vocabulary (ADR-0084 §2, §7): the organization's on Organization ›
 * Labels, a project's own on Project › Settings. Lists the keys, and for
 * whoever holds `labels.manage` there adds, changes and deletes them; a
 * project's screen also shows the organization's keys, read-only. A deleted
 * key stays on the objects, hidden, until it is added again.
 */

import React, { useMemo, useState } from 'react';
import { useQueryCache } from '@gears-frontx/react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  NativeSelect,
  NativeSelectOption,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  type PopoverContentProps,
} from '@gears-frontx/ui-kit';
import { invalidateDomainObjects } from '../data/domain';
import { LABEL_TONES, keyFromName, labelTone, type LabelEntry, type LabelNamespace } from './labels';
import { draftDefinition, draftKey, draftProblems, labelDraft, type LabelDraft } from './labelDraft';
import { deleteLabel, putLabel, useLabelVocabulary } from './useLabelVocabulary';
import { labelErrorText, useLabelText } from './labelText';
import styles from './Labels.module.css';

type Text = ReturnType<typeof useLabelText>['t'];

export interface LabelVocabularyEditorProps {
  orgId: string;
  /** The project whose own vocabulary this is; the organization's when absent. */
  projectId?: string | null;
  /** Where dialogs portal to: the MFE's themed container. */
  container?: PopoverContentProps['container'];
}

export const LabelVocabularyEditor: React.FC<LabelVocabularyEditorProps> = ({ orgId, projectId = null, container }) => {
  const { t } = useLabelText();
  const vocabulary = useLabelVocabulary(orgId, projectId);
  const cache = useQueryCache();
  const namespace: LabelNamespace = projectId ? 'project' : 'org';
  const own = useMemo(() => vocabulary.entries.filter((e) => e.namespace === namespace), [vocabulary.entries, namespace]);
  const inherited = useMemo(
    () => (namespace === 'project' ? vocabulary.entries.filter((e) => e.namespace === 'org') : []),
    [vocabulary.entries, namespace]
  );
  const canManage = namespace === 'org' ? vocabulary.canManageOrganization : vocabulary.canManageProject;
  const [editing, setEditing] = useState<{ entry: LabelEntry | null } | null>(null);
  const [deleting, setDeleting] = useState<LabelEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (vocabulary.enabled === false) {
    return namespace === 'org' ? <p className={styles.muted} data-labels-off>{t('vocab_off')}</p> : null;
  }
  if (vocabulary.loading) return <p className={styles.muted}>{t('reading')}</p>;
  if (vocabulary.error) {
    return (
      <div className={styles.row}>
        <p role="alert" className={styles.error}>
          {t('read_failed', { error: labelErrorText(t, vocabulary.error) })}
        </p>
        <Button size="sm" variant="outline" onClick={vocabulary.reload}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  const changed = () => {
    vocabulary.reload();
    // A changed key changes what chips say: lists showing objects read again.
    invalidateDomainObjects(cache, orgId);
  };

  const save = async (draft: LabelDraft) => {
    setBusy(true);
    setError(null);
    try {
      await putLabel(orgId, namespace, draftKey(draft), projectId).fetch(draftDefinition(draft));
      setEditing(null);
      changed();
    } catch (e) {
      setError(labelErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (entry: LabelEntry) => {
    setBusy(true);
    setError(null);
    try {
      await deleteLabel(orgId, namespace, entry.key, projectId).fetch(undefined);
      setDeleting(null);
      changed();
    } catch (e) {
      setError(labelErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.vocabulary} data-label-vocabulary={namespace}>
      <div className={styles.head}>
        <span className={styles.muted}>{namespace === 'org' ? t('vocab_about_org') : t('vocab_about_project')}</span>
        {canManage && (
          <Button
            size="sm"
            onClick={() => {
              setError(null);
              setEditing({ entry: null });
            }}
            data-label-add
          >
            {t('vocab_add')}
          </Button>
        )}
      </div>
      {!canManage && <p className={styles.muted} data-labels-read-only>{t('vocab_read_only')}</p>}
      {error && !editing && !deleting && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {own.length === 0 ? (
        <p className={styles.muted} data-labels-empty>
          {t('vocab_empty')}
        </p>
      ) : (
        <EntryTable
          t={t}
          entries={own}
          onEdit={
            canManage
              ? (entry) => {
                  setError(null);
                  setEditing({ entry });
                }
              : undefined
          }
          onDelete={
            canManage
              ? (entry) => {
                  setError(null);
                  setDeleting(entry);
                }
              : undefined
          }
        />
      )}
      {inherited.length > 0 && (
        <>
          <strong>{t('vocab_from_org')}</strong>
          <EntryTable t={t} entries={inherited} />
        </>
      )}
      {editing && (
        <LabelEditor
          t={t}
          entry={editing.entry}
          taken={own.map((e) => e.key)}
          busy={busy}
          error={error}
          container={container}
          onSave={(draft) => void save(draft)}
          onCancel={() => setEditing(null)}
        />
      )}
      {deleting && (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next && !busy) setDeleting(null);
          }}
        >
          <DialogContent container={container} closeLabel={t('close')} data-label-delete-dialog>
            <DialogHeader>
              <DialogTitle>{t('delete_title', { name: deleting.name })}</DialogTitle>
            </DialogHeader>
            <p>{t('delete_body')}</p>
            {error && (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button variant="destructive" disabled={busy} onClick={() => void remove(deleting)} data-label-delete-confirm>
                {t('delete')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
};

LabelVocabularyEditor.displayName = 'LabelVocabularyEditor';

function EntryTable({
  t,
  entries,
  onEdit,
  onDelete,
}: {
  t: Text;
  entries: readonly LabelEntry[];
  onEdit?: (entry: LabelEntry) => void;
  onDelete?: (entry: LabelEntry) => void;
}) {
  const kindText = (e: LabelEntry) =>
    e.kind === 'flag' ? t('kind_flag') : e.exclusive ? t('kind_enum_exclusive') : t('kind_enum');
  const assignText = (e: LabelEntry) =>
    e.assign?.startsWith('privilege:')
      ? t('assign_privilege', { privilege: e.assign.slice('privilege:'.length) })
      : t('assign_members');
  const applies = (e: LabelEntry) => {
    const to = e.applies_to ?? ['*'];
    return to.includes('*') ? t('applies_all') : to.join(', ');
  };
  return (
    <Card>
      <CardContent className={styles.tableWrap}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('vocab_col_name')}</TableHead>
              <TableHead>{t('vocab_col_id')}</TableHead>
              <TableHead>{t('vocab_col_kind')}</TableHead>
              <TableHead>{t('vocab_col_values')}</TableHead>
              <TableHead>{t('vocab_col_applies')}</TableHead>
              <TableHead>{t('vocab_col_assign')}</TableHead>
              {(onEdit || onDelete) && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.map((e) => (
              <TableRow key={e.id} data-label-entry={e.id}>
                <TableCell>
                  <Badge size="xs" variant={labelTone(e.color)} title={e.description ?? undefined}>
                    {e.name}
                  </Badge>
                </TableCell>
                <TableCell>
                  <code>{e.id}</code>
                </TableCell>
                <TableCell>{kindText(e)}</TableCell>
                <TableCell>
                  <span className={styles.chips}>
                    {(e.values ?? []).map((v) => (
                      <Badge key={v.value} size="xs" variant={labelTone(v.color ?? e.color)} title={v.value}>
                        {v.name}
                      </Badge>
                    ))}
                  </span>
                </TableCell>
                <TableCell>{applies(e)}</TableCell>
                <TableCell>{assignText(e)}</TableCell>
                {(onEdit || onDelete) && (
                  <TableCell>
                    <span className={styles.row}>
                      {onEdit && (
                        <Button size="sm" variant="ghost" onClick={() => onEdit(e)} data-label-edit={e.id}>
                          {t('edit')}
                        </Button>
                      )}
                      {onDelete && (
                        <Button size="sm" variant="ghost" onClick={() => onDelete(e)} data-label-delete={e.id}>
                          {t('delete')}
                        </Button>
                      )}
                    </span>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function ColorSelect({ t, value, onChange, label }: { t: Text; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <NativeSelect value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
      <NativeSelectOption value="">{t('color_none')}</NativeSelectOption>
      {LABEL_TONES.map((tone) => (
        <NativeSelectOption key={tone} value={tone}>
          {t(`color_${tone}`)}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

function LabelEditor({
  t,
  entry,
  taken,
  busy,
  error,
  container,
  onSave,
  onCancel,
}: {
  t: Text;
  entry: LabelEntry | null;
  taken: readonly string[];
  busy: boolean;
  error: string | null;
  container?: PopoverContentProps['container'];
  onSave: (draft: LabelDraft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<LabelDraft>(() => labelDraft(entry));
  const isNew = entry === null;
  const issues = draftProblems(draft, { isNew, taken });
  const set = (patch: Partial<LabelDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setValue = (i: number, patch: Partial<LabelDraft['values'][number]>) =>
    setDraft((d) => ({ ...d, values: d.values.map((v, j) => (j === i ? { ...v, ...patch } : v)) }));

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <DialogContent container={container} closeLabel={t('close')} data-label-editor>
        <DialogHeader>
          <DialogTitle>{isNew ? t('editor_new') : t('editor_edit', { name: entry.name })}</DialogTitle>
        </DialogHeader>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault();
            if (issues.length === 0) onSave(draft);
          }}
        >
          <label className={styles.field}>
            {t('field_name')}
            <Input value={draft.name} onChange={(e) => set({ name: e.target.value })} data-label-name />
          </label>
          <label className={styles.field}>
            {t('field_key')}
            <Input
              value={isNew ? draft.key : entry.key}
              placeholder={isNew ? draftKey(draft) : undefined}
              disabled={!isNew}
              onChange={(e) => set({ key: e.target.value })}
              data-label-key-input
            />
            <span className={styles.hint}>{t('field_key_hint')}</span>
          </label>
          <label className={styles.field}>
            {t('field_description')}
            <Textarea value={draft.description} rows={2} onChange={(e) => set({ description: e.target.value })} />
          </label>
          <div className={styles.row}>
            <label className={styles.row}>
              {t('field_kind')}
              <NativeSelect
                value={draft.kind}
                onChange={(e) => set({ kind: e.target.value === 'enum' ? 'enum' : 'flag' })}
                data-label-kind
              >
                <NativeSelectOption value="flag">{t('kind_flag')}</NativeSelectOption>
                <NativeSelectOption value="enum">{t('kind_enum')}</NativeSelectOption>
              </NativeSelect>
            </label>
            {draft.kind === 'enum' && (
              <label className={styles.option}>
                <Checkbox checked={draft.exclusive} onCheckedChange={(v) => set({ exclusive: v === true })} />
                {t('field_exclusive')}
              </label>
            )}
          </div>
          {draft.kind === 'enum' && (
            <fieldset className={styles.key} data-label-values>
              <legend className={styles.keyName}>{t('field_values')}</legend>
              {draft.values.map((v, i) => (
                <div key={i} className={styles.row} data-label-value-row={i}>
                  <Input
                    value={v.value}
                    aria-label={t('field_value_key')}
                    placeholder={t('field_value_key')}
                    onChange={(e) => setValue(i, { value: e.target.value })}
                  />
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
                  />
                  <ColorSelect t={t} value={v.color} label={t('field_color')} onChange={(color) => setValue(i, { color })} />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={t('value_remove', { value: v.value || String(i + 1) })}
                    onClick={() => setDraft((d) => ({ ...d, values: d.values.filter((_, j) => j !== i) }))}
                  >
                    ✕
                  </Button>
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setDraft((d) => ({ ...d, values: [...d.values, { value: '', name: '', color: '' }] }))}
                  data-label-value-add
                >
                  {t('value_add')}
                </Button>
              </div>
            </fieldset>
          )}
          <div className={styles.row}>
            <label className={styles.row}>
              {t('field_color')}
              <ColorSelect t={t} value={draft.color} label={t('field_color')} onChange={(color) => set({ color })} />
            </label>
            <label className={styles.row}>
              {t('field_icon')}
              <Input value={draft.icon} placeholder={t('field_icon_hint')} onChange={(e) => set({ icon: e.target.value })} />
            </label>
          </div>
          <label className={styles.field}>
            {t('field_applies')}
            <Input value={draft.appliesTo} onChange={(e) => set({ appliesTo: e.target.value })} data-label-applies />
            <span className={styles.hint}>{t('field_applies_hint')}</span>
          </label>
          <div className={styles.row}>
            <label className={styles.row}>
              {t('field_assign')}
              <NativeSelect
                value={draft.assign}
                onChange={(e) => set({ assign: e.target.value === 'privilege' ? 'privilege' : 'members' })}
                data-label-assign
              >
                <NativeSelectOption value="members">{t('assign_option_members')}</NativeSelectOption>
                <NativeSelectOption value="privilege">{t('assign_option_privilege')}</NativeSelectOption>
              </NativeSelect>
            </label>
            {draft.assign === 'privilege' && (
              <Input
                value={draft.privilege}
                aria-label={t('field_privilege')}
                placeholder="compliance.label"
                onChange={(e) => set({ privilege: e.target.value })}
              />
            )}
          </div>
          {issues.length > 0 && (
            <ul className={styles.problems} data-label-problems>
              {issues.map((p, i) => (
                <li key={`${p.key}:${i}`}>{t(p.key, p.params)}</li>
              ))}
            </ul>
          )}
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy || issues.length > 0} data-label-save>
              {busy ? t('saving') : t('save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
