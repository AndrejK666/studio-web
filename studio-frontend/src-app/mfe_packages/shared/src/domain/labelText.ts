/**
 * The label components' own dictionary (`screen.shared.labels`), so a screen
 * of any MFE that draws chips, a picker or a vocabulary needs no strings of
 * its own for them.
 */

import { errorMessage } from '../errors/message';
import { parseProblemDetails, refusalReason, refusalText } from '../errors/problemDetails';
import { createScreenTranslations, type ScreenText } from '../i18n/screenText';
import type { TranslationModules } from '../i18n/screenTranslations';
import { LABEL_REFUSALS } from './labels';

export const useLabelText = createScreenTranslations(
  'shared',
  'labels',
  import.meta.glob('./i18n/*.json') as TranslationModules,
  './i18n'
);

/** A refused label route or write in the reader's words: a known refusal by its reason, else the gear's sentence. */
export function labelErrorText(t: ScreenText, error: unknown): string {
  const reasons = [
    refusalReason(error),
    ...parseProblemDetails(error).violations.map((v) => (typeof v.type === 'string' ? v.type : null)),
  ];
  for (const reason of reasons) {
    const key = reason ? LABEL_REFUSALS[reason] : undefined;
    if (key) return t(key);
  }
  return refusalText(error) ?? errorMessage(error);
}
