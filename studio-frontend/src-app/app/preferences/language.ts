/**
 * The person's language: one of their preferences (`app.language` in
 * `/me/ui-preferences`), applied when they sign in, on any device, and chosen
 * in the user menu beside the theme. Only the languages whose dictionaries are
 * kept complete are offered (the locale parity check keeps en and ru whole).
 */

import { useCallback, useEffect } from 'react';
import { useTranslation, type Language } from '@gears-frontx/react';
import { usePreference } from './uiPreferences';

export const LANGUAGE_PREFERENCE = 'app.language';

/** The languages offered, each in its own words. */
export const LANGUAGE_CHOICES = [
  { value: 'en', label: 'English' },
  { value: 'ru', label: 'Русский' },
] as const;

export type LanguageChoice = (typeof LANGUAGE_CHOICES)[number]['value'];

/** A remembered value as a choice offered; anything else is none. */
export function languageChoiceOf(value: string | null | undefined): LanguageChoice | null {
  return LANGUAGE_CHOICES.find((c) => c.value === value)?.value ?? null;
}

/** The remembered choice, applied once it is known, and a way to change both. */
export function useLanguageChoice(): [LanguageChoice, (choice: LanguageChoice) => void] {
  const [saved, save] = usePreference(LANGUAGE_PREFERENCE);
  const { language, setLanguage } = useTranslation();
  const remembered = languageChoiceOf(saved);

  // Nothing remembered leaves the language the shell started with (the browser's).
  useEffect(() => {
    if (remembered && remembered !== language) setLanguage(remembered as Language);
  }, [remembered, language, setLanguage]);

  const choose = useCallback(
    (choice: LanguageChoice) => {
      setLanguage(choice as Language);
      save(choice);
    },
    [save, setLanguage]
  );

  return [remembered ?? languageChoiceOf(language) ?? 'en', choose];
}
