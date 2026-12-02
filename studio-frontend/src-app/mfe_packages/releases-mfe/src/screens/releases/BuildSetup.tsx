/**
 * How the project builds (ADR-0054 §7), on Releases' Build stage: from
 * `product.gdl` on gears, or from the repository's own Dockerfiles and Helm
 * chart. Shows it, and lets a member who may write the project's settings
 * set or replace the own build -- by hand, or filled from a `.json` file of
 * the repository -- or go back to gears. The rules are in
 * `model/project-build.ts`; the server checks them again and its refusal
 * (a 403 included) is shown as it says it.
 */

import { useEffect, useState } from 'react';
import { Badge, Button, Checkbox, Input } from '@gears-frontx/ui-kit';
import { isNotFound, useScreenAvailability } from '@constructor-studio/mfe-shared';
import { ROUTES } from '../../model/path';
import type { ProjectBuild } from '../../api/types';
import {
  DEFAULT_BUILD_FILE,
  buildOf,
  emptyImage,
  formOf,
  isOwnBuild,
  type BuildForm,
  type ImageForm,
} from '../../model/project-build';
import { Confirm, ErrorLine, errText, useApi, useReleases } from './parts';
import styles from './ReleasesScreen.module.css';

export function BuildSetup({
  round,
  onChanged,
  onEnvironment,
}: {
  /** Bumped when the screen reads again. */
  round: number;
  onChanged: (message: string) => void;
  /** Open the Environment stage, where each environment's deploy values are. */
  onEnvironment: () => void;
}) {
  const { t, projectId } = useReleases();
  const api = useApi();
  const [build, setBuild] = useState<ProjectBuild | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [form, setForm] = useState<BuildForm | null>(null);
  const [toGears, setToGears] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .projectBuild({ projectId })
      .fetch({ staleTime: 0 })
      .then((b) => {
        if (!live) return;
        setBuild(b);
        setReadError(null);
      })
      .catch((e: unknown) => live && setReadError(isNotFound(e) ? null : errText(e)));
    return () => {
      live = false;
    };
  }, [api, projectId, round]);

  const save = async (next: ProjectBuild, message: string) => {
    setBusy(true);
    setError(null);
    try {
      setBuild(await api.saveProjectBuild(projectId).fetch(next));
      setForm(null);
      setToGears(false);
      onChanged(message);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = () => {
    if (!form) return;
    const out = buildOf(form);
    if (out.problem) {
      setError(t(out.problem.key, out.problem.params));
      return;
    }
    void save(out.build, t('build_setup_saved'));
  };

  const own = isOwnBuild(build);
  // Building on gears needs the Project product kit; without it (Glasshouse)
  // a project builds only its repository's own Dockerfile.
  const gears = useScreenAvailability().route(ROUTES.product);
  return (
    <section className={styles.card} data-build-setup={own ? 'own' : 'gears'}>
      <div className={styles.sectionHead}>
        <span className={styles.groupText}>
          <h3 className={styles.subTitle}>{t('build_setup')}</h3>
          <Badge variant={own ? 'info' : 'secondary'}>{t(own ? 'build_setup_own' : gears ? 'build_setup_gears' : 'build_setup_none')}</Badge>
        </span>
        {!form && (
          <span className={styles.row}>
            <Button size="sm" variant="outline" onClick={() => { setError(null); setForm(formOf(build)); }} data-build-setup-edit>
              {t(own ? 'build_setup_edit' : 'build_setup_set_own')}
            </Button>
            {own && gears && (
              <Button size="sm" variant="outline" onClick={() => { setError(null); setToGears(true); }} data-build-setup-gears>
                {t('build_setup_to_gears')}
              </Button>
            )}
          </span>
        )}
      </div>
      {readError && <ErrorLine>{readError}</ErrorLine>}
      {!form && build && (own ? <OwnBuildFacts build={build} /> : <p className={styles.muted}>{t(gears ? 'build_setup_gears_about' : 'build_setup_none_about')}</p>)}
      {!form && own && (
        <p className={styles.muted}>
          {t('build_setup_values_where')}{' '}
          <button type="button" className={styles.link} onClick={onEnvironment} data-build-setup-values>
            {t('build_setup_values_open')}
          </button>
        </p>
      )}
      {form && (
        <BuildEditor
          form={form}
          busy={busy}
          onForm={setForm}
          onSave={submit}
          onCancel={() => { setForm(null); setError(null); }}
          onError={setError}
        />
      )}
      {error && !toGears && <ErrorLine>{error}</ErrorLine>}
      {toGears && (
        <Confirm
          title={t('build_setup_to_gears_title')}
          body={t('build_setup_to_gears_body')}
          confirmLabel={t('build_setup_to_gears')}
          busy={busy}
          error={error}
          onCancel={() => { setToGears(false); setError(null); }}
          onConfirm={() => void save({ kind: 'gears' }, t('build_setup_on_gears'))}
        />
      )}
    </section>
  );
}

/** The own build as it is saved: each image, the chart, the cache. */
function OwnBuildFacts({ build }: { build: ProjectBuild }) {
  const { t } = useReleases();
  return (
    <div className={styles.stack} data-build-setup-facts>
      <ul className={styles.rows}>
        {(build.images ?? []).map((i) => {
          const args = Object.entries(i.build_args ?? {});
          return (
            <li key={i.app} className={styles.wrapRow} data-build-setup-image={i.app}>
              <b>{i.app}</b>
              <span className={styles.muted}>
                {t('build_setup_image_line', { name: i.name, dockerfile: i.dockerfile, context: i.context ?? '.' })}
                {i.target ? ` · ${t('build_setup_target_line', { target: i.target })}` : ''}
              </span>
              {args.length > 0 && (
                <code className={styles.mono}>{args.map(([k, v]) => `${k}=${v}`).join(' ')}</code>
              )}
            </li>
          );
        })}
      </ul>
      <dl className={styles.facts}>
        <dt>{t('build_setup_chart')}</dt>
        <dd>
          {build.chart ? (
            <code>{build.chart}</code>
          ) : (
            t('build_setup_default_chart_line', {
              port: build.web?.port ?? 8080,
              paths: (build.web?.writable_paths ?? []).join(', ') || '—',
            })
          )}
        </dd>
        <dt>{t('build_setup_cache')}</dt>
        <dd>
          {build.cache
            ? t('build_setup_cache_line', { size: build.cache.size ?? '', storage: build.cache.storage_class || t('build_setup_default_class') })
            : t('build_setup_no_cache')}
        </dd>
      </dl>
    </div>
  );
}

/** The own build's form: images with their build args, the chart, the cache. */
function BuildEditor({
  form,
  busy,
  onForm,
  onSave,
  onCancel,
  onError,
}: {
  form: BuildForm;
  busy: boolean;
  onForm: (f: BuildForm) => void;
  onSave: () => void;
  onCancel: () => void;
  onError: (message: string | null) => void;
}) {
  const { t, projectId } = useReleases();
  const api = useApi();
  const [path, setPath] = useState(DEFAULT_BUILD_FILE);
  const [reading, setReading] = useState(false);
  const setImage = (n: number, patch: Partial<ImageForm>) =>
    onForm({ ...form, images: form.images.map((i, k) => (k === n ? { ...i, ...patch } : i)) });

  const fill = async () => {
    setReading(true);
    onError(null);
    try {
      onForm(formOf(await api.projectBuildFile({ projectId, path: path.trim() }).fetch({ staleTime: 0 })));
    } catch (e) {
      onError(isNotFound(e) ? t('build_setup_no_file', { path: path.trim() }) : errText(e));
    } finally {
      setReading(false);
    }
  };

  return (
    <div className={styles.stack} data-build-setup-form>
      <div className={styles.row} data-build-setup-file>
        <span className={styles.muted}>{t('build_setup_from_file')}</span>
        <Input
          className={styles.grow}
          value={path}
          onChange={(e) => setPath(e.target.value)}
          aria-label={t('build_setup_file_path')}
        />
        <Button size="sm" variant="outline" disabled={reading || busy || !path.trim()} onClick={() => void fill()} data-build-setup-fill>
          {t('build_setup_fill')}
        </Button>
      </div>
      {form.images.map((i, n) => (
        <fieldset key={n} className={styles.card} data-build-setup-image-form={n}>
          <div className={styles.sectionHead}>
            <b>{t('build_setup_image_n', { image: n + 1 })}</b>
            {form.images.length > 1 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onForm({ ...form, images: form.images.filter((_, k) => k !== n) })}
              >
                {t('remove')}
              </Button>
            )}
          </div>
          <div className={styles.formRow}>
            <Field label={t('build_setup_app')} value={i.app} placeholder="backend" onChange={(app) => setImage(n, { app })} />
            <Field label={t('build_setup_name')} value={i.name} placeholder="shop-api" onChange={(name) => setImage(n, { name })} />
          </div>
          <div className={styles.formRow}>
            <Field
              label={t('build_setup_dockerfile')}
              value={i.dockerfile}
              placeholder="deploy/Dockerfile"
              onChange={(dockerfile) => setImage(n, { dockerfile })}
            />
            <Field label={t('build_setup_context')} value={i.context} placeholder="." onChange={(context) => setImage(n, { context })} />
            <Field label={t('build_setup_target')} value={i.target} placeholder="runtime" onChange={(target) => setImage(n, { target })} />
          </div>
          <div className={styles.field}>
            <span>{t('build_setup_args')}</span>
            {i.args.map((a, k) => (
              <div key={k} className={styles.row} data-build-arg={k}>
                <Input
                  className={styles.mono}
                  value={a.key}
                  placeholder="APP"
                  aria-label={t('build_setup_arg_name')}
                  onChange={(e) =>
                    setImage(n, { args: i.args.map((x, j) => (j === k ? { ...x, key: e.target.value.toUpperCase() } : x)) })
                  }
                />
                <span>=</span>
                <Input
                  className={`${styles.mono} ${styles.grow}`}
                  value={a.value}
                  aria-label={t('build_setup_arg_value')}
                  onChange={(e) => setImage(n, { args: i.args.map((x, j) => (j === k ? { ...x, value: e.target.value } : x)) })}
                />
                <Button size="sm" variant="outline" onClick={() => setImage(n, { args: i.args.filter((_, j) => j !== k) })}>
                  {t('remove')}
                </Button>
              </div>
            ))}
            <span>
              <Button size="sm" variant="outline" onClick={() => setImage(n, { args: [...i.args, { key: '', value: '' }] })} data-build-arg-add>
                {t('build_setup_arg_add')}
              </Button>
            </span>
          </div>
        </fieldset>
      ))}
      <span>
        <Button size="sm" variant="outline" onClick={() => onForm({ ...form, images: [...form.images, emptyImage()] })} data-build-setup-add-image>
          {t('build_setup_add_image')}
        </Button>
      </span>
      <div className={styles.formRow}>
        <Field
          label={t('build_setup_chart')}
          value={form.chart}
          placeholder={t('build_setup_chart_placeholder')}
          onChange={(chart) => onForm({ ...form, chart })}
        />
      </div>
      {!form.chart.trim() && (
        <fieldset className={styles.card} data-build-setup-web>
          <div className={styles.sectionHead}>
            <b>{t('build_setup_default_chart')}</b>
          </div>
          <div className={styles.formRow}>
            <Field label={t('build_setup_port')} value={form.web.port} placeholder="8080" onChange={(port) => onForm({ ...form, web: { ...form.web, port } })} />
            <Field
              label={t('build_setup_health_path')}
              value={form.web.healthPath}
              placeholder="/"
              onChange={(healthPath) => onForm({ ...form, web: { ...form.web, healthPath } })}
            />
            <Field
              label={t('build_setup_run_as_user')}
              value={form.web.runAsUser}
              placeholder="10001"
              onChange={(runAsUser) => onForm({ ...form, web: { ...form.web, runAsUser } })}
            />
          </div>
          <div className={styles.formRow}>
            <Field
              label={t('build_setup_writable_paths')}
              value={form.web.writablePaths}
              placeholder="/data, /config"
              onChange={(writablePaths) => onForm({ ...form, web: { ...form.web, writablePaths } })}
            />
          </div>
          <label className={styles.row}>
            <Checkbox
              checked={form.web.readOnlyRoot}
              onCheckedChange={(v) => onForm({ ...form, web: { ...form.web, readOnlyRoot: v === true } })}
              data-build-setup-readonly
            />
            <span>{t('build_setup_read_only_root')}</span>
          </label>
        </fieldset>
      )}
      <label className={styles.row}>
        <Checkbox checked={form.cache} onCheckedChange={(v) => onForm({ ...form, cache: v === true })} data-build-setup-cache />
        <span>{t('build_setup_keep_cache')}</span>
      </label>
      {form.cache && (
        <div className={styles.formRow}>
          <Field
            label={t('build_setup_cache_size')}
            value={form.cacheSize}
            placeholder="50"
            onChange={(cacheSize) => onForm({ ...form, cacheSize })}
          />
          <Field
            label={t('build_setup_storage_class')}
            value={form.storageClass}
            placeholder={t('build_setup_default_class')}
            onChange={(storageClass) => onForm({ ...form, storageClass })}
          />
        </div>
      )}
      <div className={styles.row}>
        <Button size="sm" disabled={busy} onClick={onSave} data-build-setup-save>
          {t('save')}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className={`${styles.field} ${styles.grow}`}>
      <span>{label}</span>
      <Input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
