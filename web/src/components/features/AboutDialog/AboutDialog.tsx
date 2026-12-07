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
        aria-label="关于 SlideCraft"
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
              <p className={styles.tagline}>{APP_META.tagline}</p>
            </div>
          </div>

          <button
            type="button"
            className={styles.closeBtn}
            aria-label="关闭窗口"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className={styles.body}>
          <div className={styles.metaGrid}>
            <div className={styles.metaRow}>
              <span className={styles.metaLabel}>当前版本</span>
              <span className={styles.metaValue}>v{APP_META.version} (Rust + Tauri 2)</span>
            </div>
            <div className={styles.metaRow}>
              <span className={styles.metaLabel}>作者</span>
              <span className={styles.metaValue}>{APP_META.author}</span>
            </div>
            <div className={styles.metaRow}>
              <span className={styles.metaLabel}>GitHub 仓库</span>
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
              <span className={styles.metaLabel}>开源协议</span>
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
                    <span>正在连接 GitHub 检查最新版本...</span>
                  </>
                ) : updateResult?.status === 'update-available' ? (
                  <>
                    <Sparkles size={14} className={styles.statusNew} />
                    <span className={styles.statusNew}>
                      发现新版本 v{updateResult.latestVersion}
                    </span>
                  </>
                ) : updateResult?.status === 'up-to-date' ? (
                  <>
                    <CheckCircle2 size={14} className={styles.statusOk} />
                    <span>当前已是最新版本</span>
                  </>
                ) : updateResult?.status === 'error' ? (
                  <>
                    <AlertCircle size={14} className={styles.statusErr} />
                    <span>更新检查失败</span>
                  </>
                ) : (
                  <span>版本更新</span>
                )}
              </div>

              <Button
                variant="secondary"
                size="sm"
                disabled={checkingUpdate}
                onClick={onCheckUpdate}
              >
                <RefreshCw size={12} className={checkingUpdate ? styles.spinner : ''} />
                <span>检查更新</span>
              </Button>
            </div>

            {updateResult?.status === 'update-available' && (
              <>
                <p className={styles.updateDesc}>
                  GitHub 已发布 <strong>v{updateResult.latestVersion}</strong>（当前运行 v
                  {updateResult.currentVersion}）。前往 Release 页面即可下载对应平台最新安装包。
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
                    <span>前往 GitHub 下载新版</span>
                  </Button>
                </div>
              </>
            )}

            {updateResult?.status === 'up-to-date' && (
              <p className={styles.updateDesc}>
                已与 GitHub Releases 同步比对，当前 v{updateResult.currentVersion} 为最新稳定版。
              </p>
            )}

            {updateResult?.status === 'error' && (
              <p className={styles.updateDesc}>
                {updateResult.errorMessage || '无法连接 GitHub，请稍后重试。'}
              </p>
            )}
          </div>

          <div className={styles.footer}>
            基于原生 Rust OOXML / OMML 编译器与本机浏览器 CDP 引擎构建
          </div>
        </div>
      </div>
    </div>
  );
};
