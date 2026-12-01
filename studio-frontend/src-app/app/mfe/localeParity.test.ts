/**
 * Every key of a screen's `en.json` is in its `ru.json`, in every MFE and in the shell.
 *
 * `loadScreenTranslations` shows English where a locale is missing a key, so a
 * forgotten Russian string no longer renders as a raw key — it renders as
 * English, and nothing else would notice. Three such keys went unnoticed for a
 * month before the loader existed.
 *
 * Here with the shell's other checks across MFEs rather than in mfe-shared,
 * which every MFE depends on and which depends on none. The MFEs are found, not
 * listed: every package with screens, but the `_`-prefixed template and fixture,
 * and every `i18n` folder under its screens, a section's own included.
 * Only `ru`: the other locales are English copies.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { listMfePackages } from '../../../scripts/lib/kits-layout.mjs';

/** studio-frontend: its src-app/mfe_packages and a kit's ../kits/<slug>/mfe. */
const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** The shell's own dictionary, held to the same rule. */
const SHELL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../i18n');

const read = (file: string): Record<string, string> => JSON.parse(readFileSync(file, 'utf8'));

const screens = listMfePackages(FRONTEND)
  .filter((mfe) => !mfe.name.startsWith('_'))
  .map((mfe) => ({ mfe: mfe.name, root: path.join(mfe.dir, 'src', 'screens') }))
  .filter(({ root }) => existsSync(root))
  .flatMap(({ mfe, root }) =>
    readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((entry) => path.basename(entry) === 'i18n')
      .map((entry) => ({ mfe, root, entry }))
      .filter(({ root, entry }) => existsSync(path.join(root, entry, 'en.json')))
  )
  .map(({ mfe, root, entry }) => ({
    name: path.join(mfe, 'src', 'screens', entry),
    dir: path.join(root, entry),
  }))
  .concat({ name: 'app/i18n', dir: SHELL });

describe('ru.json keeps up with en.json', () => {
  it('finds the screens it checks', () => {
    expect(screens.length).toBeGreaterThan(0);
  });

  it.each(screens)('$name', ({ dir }) => {
    const en = read(path.join(dir, 'en.json'));
    const ru = existsSync(path.join(dir, 'ru.json')) ? read(path.join(dir, 'ru.json')) : {};
    expect(Object.keys(en).filter((key) => !(key in ru))).toEqual([]);
  });
});
