import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { fetchRuntimeInfo, isTauriDesktop } from '../api/tauriRuntime';
import { Locale, MESSAGES, Messages } from './messages';

const STORAGE_KEY = 'slidecraft.locale';

export function resolveLocaleFromTag(tag: string | null | undefined): Locale {
  const clean = (tag || '').trim().toLowerCase();
  if (clean.startsWith('zh')) {
    return 'zh';
  }
  return 'en';
}

function getStoredLocale(): Locale | null {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v === 'en' || v === 'zh') return v;
  } catch {
    // ignore storage access issues
  }
  return null;
}

function detectInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'en';
  const stored = getStoredLocale();
  if (stored) return stored;

  // Query param override for testing/preview (?lang=en / ?lang=zh)
  try {
    const param = new URLSearchParams(window.location.search).get('lang');
    if (param === 'en' || param === 'zh') return param;
  } catch {
    // ignore
  }

  return resolveLocaleFromTag(navigator.language || navigator.languages?.[0]);
}

let activeLocaleRef: Locale = detectInitialLocale();

export function getActiveLocale(): Locale {
  return activeLocaleRef;
}

export function getActiveMessages(): Messages {
  return MESSAGES[activeLocaleRef];
}

interface LocaleContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  t: Messages;
}

const LocaleContext = createContext<LocaleContextValue>({
  locale: 'en',
  setLocale: () => {},
  toggleLocale: () => {},
  t: MESSAGES.en,
});

export const LocaleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<Locale>(() => detectInitialLocale());

  const applyLocale = useCallback((next: Locale, persist: boolean) => {
    activeLocaleRef = next;
    setLocaleState(next);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
    }
    if (persist) {
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    activeLocaleRef = locale;
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  }, [locale]);

  // Honor OS LANG / LC_ALL / LC_MESSAGES in Tauri desktop when user hasn't picked manually
  useEffect(() => {
    if (!isTauriDesktop()) return;
    if (getStoredLocale()) return;
    fetchRuntimeInfo()
      .then((info) => {
        if (info.systemLocale) {
          applyLocale(resolveLocaleFromTag(info.systemLocale), false);
        }
      })
      .catch(() => {});
  }, [applyLocale]);

  const setLocale = useCallback(
    (next: Locale) => {
      applyLocale(next, true);
    },
    [applyLocale]
  );

  const toggleLocale = useCallback(() => {
    applyLocale(locale === 'zh' ? 'en' : 'zh', true);
  }, [locale, applyLocale]);

  return (
    <LocaleContext.Provider
      value={{
        locale,
        setLocale,
        toggleLocale,
        t: MESSAGES[locale],
      }}
    >
      {children}
    </LocaleContext.Provider>
  );
};

export function useI18n(): LocaleContextValue {
  return useContext(LocaleContext);
}
