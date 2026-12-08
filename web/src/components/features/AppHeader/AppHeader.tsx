import React from 'react';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import { useI18n } from '../../../i18n/LocaleContext';
import type { BundleDiscoveryResult, BundleSession } from '../../../types/domain';
import { Popover } from '../../ui/Popover/Popover';
import styles from './AppHeader.module.css';

interface AppHeaderProps {
  isStudio: boolean;
  session: BundleSession | null;
  discovery: BundleDiscoveryResult | null;
  onBackToImport: () => void;
  onSwitchEntry: (entryHtml: string) => void;
  onOpenSpec: () => void;
  onOpenAbout: () => void;
  hasUpdateAvailable?: boolean;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  isStudio,
  session,
  discovery,
  onBackToImport,
  onSwitchEntry,
  onOpenSpec,
  onOpenAbout,
  hasUpdateAvailable = false,
}) => {
  const { locale, toggleLocale, t } = useI18n();

  return (
    <header className={styles.header}>
      <div className={styles.left}>
        <button type="button" className={styles.brand} onClick={onBackToImport}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <rect width="24" height="24" rx="5" fill="#141413" />
            <rect x="5" y="6" width="14" height="8" rx="1.5" fill="#FFFFFF" />
            <rect x="5" y="16" width="9" height="2.5" rx="1" fill="#D94E28" />
          </svg>
          <span className={styles.brandName}>SlideCraft</span>
        </button>

        {isStudio && session && discovery && (
          <>
            <span className={styles.sep}>/</span>
            <span className={styles.bundleName}>{session.bundleName}</span>
            <Popover
              trigger={(_, toggle) => (
                <button
                  type="button"
                  className={styles.popoverTrigger}
                  onClick={toggle}
                >
                  <span>
                    {t.header.entrySummary(
                      discovery.activeEntryHtml,
                      session.files.length
                    )}
                  </span>
                  <ChevronDown size={13} />
                </button>
              )}
            >
              {(close) => (
                <div className={styles.popoverContent}>
                  <div className={styles.popoverTitle}>
                    {t.header.loadedAssetsTitle}
                  </div>
                  <div className={styles.fileList}>
                    {session.files.map((f) => (
                      <div key={f.relativePath} className={styles.fileRow}>
                        <span className={styles.filePath} title={f.relativePath}>
                          {f.relativePath}
                        </span>
                        <span className={styles.fileRole}>
                          {t.header.fileRole[f.category] || f.roleTag}
                        </span>
                      </div>
                    ))}
                  </div>

                  {session.htmlCandidates.length > 1 && (
                    <div>
                      <div className={styles.popoverTitle}>
                        {t.header.switchEntryLabel}
                      </div>
                      <select
                        className={styles.entrySelect}
                        value={
                          discovery.paginationMode === 'multi-html'
                            ? ''
                            : discovery.activeEntryHtml
                        }
                        onChange={(e) => {
                          onSwitchEntry(e.target.value);
                          close();
                        }}
                      >
                        <option value="">
                          {t.header.autoMergeAll(session.orderedSlideHtmls.length)}
                        </option>
                        {session.htmlCandidates.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </Popover>
          </>
        )}
      </div>

      <div className={styles.rightActions}>
        {isStudio ? (
          <button type="button" className={styles.rightLink} onClick={onBackToImport}>
            <ArrowLeft size={14} />
            <span>{t.header.importAnother}</span>
          </button>
        ) : (
          <button type="button" className={styles.rightLink} onClick={onOpenSpec}>
            {t.header.htmlSpec}
          </button>
        )}

        <button
          type="button"
          className={styles.rightLink}
          onClick={onOpenAbout}
          title={hasUpdateAvailable ? t.header.aboutUpdateTooltip : t.header.aboutTooltip}
        >
          <span>{t.header.about}</span>
          {hasUpdateAvailable && (
            <span className={styles.updateDot} aria-label={t.header.aboutUpdateTooltip} />
          )}
        </button>

        <button
          type="button"
          className={styles.langToggle}
          onClick={toggleLocale}
          title={t.header.switchLangTooltip}
          aria-label={t.header.switchLangTooltip}
        >
          {locale === 'zh' ? 'EN' : '中文'}
        </button>
      </div>
    </header>
  );
};
