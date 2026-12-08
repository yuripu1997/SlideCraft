import React, { useEffect } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { APP_META } from '../../../config/appMeta';
import { useI18n } from '../../../i18n/LocaleContext';
import {
  openExternalUrl,
  UpdateCheckResult,
} from '../../../services/updateChecker';
import { Button } from '../../ui/Button/Button';
import styles from './AboutDialog.module.css';

interface AboutDialogProps {
  open: boolean;
  onClose: () => void;
  updateResult: UpdateCheckResult | null;
  checkingUpdate: boolean;
  onCheckUpdate: () => void;
}

export const AboutDialog: React.FC<AboutDialogProps> = ({
  open,
  onClose,
  updateResult,
  checkingUpdate,
  onCheckUpdate,
}) => {
  const { t } = useI18n();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isUpdateAvailable = updateResult?.status === 'update-available';

  return (
    <div className={styles.backdrop} onClick={onClose}>
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t.aboutDialog.ariaLabel}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.header}>
          <div className={styles.brandRow}>
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none">
              <rect width="24" height="24" rx="5.5" fill="#141413" />
              <rect x="5" y="6" width="14" height="8" rx="1.5" fill="#FFFFFF" />
              <rect x="5" y="16" width="9" height="2.5" rx="1" fill="#D94E28" />
            </svg>
            <div className={styles.brandMeta}>
              <div className={styles.titleLine}>
                <h2 className={styles.title}>{APP_META.name}</h2>
                <span className={styles.versionPill}>v{APP_META.version}</span>
              </div>
              <p className={styles.tagline}>{t.app.tagline}</p>
            </div>
          </div>

          <button
            type="button"
            className={styles.closeBtn}
            aria-label={t.aboutDialog.closeAria}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className={styles.body}>
          <div className={styles.metaGrid}>
            <div className={styles.metaRow}>
              <span className={styles.metaLabel}>{t.aboutDialog.currentVersion}</span>
              <span className={styles.metaValue}>v{APP_META.version} (Rust + Tauri 2)</span>
            </div>
            <div className={styles.metaRow}>
              <span className={styles.metaLabel}>{t.aboutDialog.author}</span>
              <span className={styles.metaValue}>{APP_META.author}</span>
            </div>
            <div className={styles.metaRow}>
              <span className={styles.metaLabel}>{t.aboutDialog.githubRepo}</span>
              <button
                type="button"
                className={styles.repoLink}
                onClick={() => void openExternalUrl(APP_META.githubUrl)}
              >
                <span>
                  {APP_META.githubOwner}/{APP_META.githubRepo}
                </span>
                <ExternalLink size={12} />
              </button>
            </div>
            <div className={styles.metaRow}>
              <span className={styles.metaLabel}>{t.aboutDialog.license}</span>
              <span className={styles.metaValue}>{APP_META.license} License</span>
            </div>
          </div>

          <div
            className={`${styles.updateCard} ${
              isUpdateAvailable ? styles.updateCardNew : ''
            }`}
          >
            <div className={styles.updateHeader}>
              <div className={styles.updateStatusRow}>
                {checkingUpdate ? (
                  <>
                    <Loader2 size={14} className={styles.spinner} />
                    <span>{t.aboutDialog.checkingUpdate}</span>
                  </>
                ) : updateResult?.status === 'update-available' ? (
                  <>
                    <Sparkles size={14} className={styles.statusNew} />
                    <span className={styles.statusNew}>
                      {t.aboutDialog.updateAvailable(updateResult.latestVersion || '')}
                    </span>
                  </>
                ) : updateResult?.status === 'up-to-date' ? (
                  <>
                    <CheckCircle2 size={14} className={styles.statusOk} />
                    <span>{t.aboutDialog.upToDate}</span>
                  </>
                ) : updateResult?.status === 'error' ? (
                  <>
                    <AlertCircle size={14} className={styles.statusErr} />
                    <span>{t.aboutDialog.checkFailed}</span>
                  </>
                ) : (
                  <span>{t.aboutDialog.updateTitle}</span>
                )}
              </div>

              <Button
                variant="secondary"
                size="sm"
                disabled={checkingUpdate}
                onClick={onCheckUpdate}
              >
                <RefreshCw size={12} className={checkingUpdate ? styles.spinner : ''} />
                <span>{t.aboutDialog.checkNowBtn}</span>
              </Button>
            </div>

            {updateResult?.status === 'update-available' && (
              <>
                <p className={styles.updateDesc}>
                  {t.aboutDialog.updateDescNew(
                    updateResult.latestVersion || '',
                    updateResult.currentVersion
                  )}
                </p>
                {updateResult.releaseNotes && (
                  <pre className={styles.releaseNotes}>
                    {updateResult.releaseNotes.slice(0, 480)}
                  </pre>
                )}
                <div className={styles.updateActions}>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      void openExternalUrl(
                        updateResult.releaseUrl || APP_META.releasesUrl
                      )
                    }
                  >
                    <Download size={13} />
                    <span>{t.aboutDialog.downloadNewBtn}</span>
                  </Button>
                </div>
              </>
            )}

            {updateResult?.status === 'up-to-date' && (
              <p className={styles.updateDesc}>
                {t.aboutDialog.updateDescOk(updateResult.currentVersion)}
              </p>
            )}

            {updateResult?.status === 'error' && (
              <p className={styles.updateDesc}>
                {updateResult.errorMessage || t.aboutDialog.updateDescErrFallback}
              </p>
            )}
          </div>

          <div className={styles.footer}>{t.aboutDialog.footerNote}</div>
        </div>
      </div>
    </div>
  );
};
