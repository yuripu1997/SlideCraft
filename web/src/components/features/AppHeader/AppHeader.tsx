import React from 'react';
import { ArrowLeft, ChevronDown } from 'lucide-react';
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
                    入口: {discovery.activeEntryHtml} · {session.files.length} 个文件
                  </span>
                  <ChevronDown size={13} />
                </button>
              )}
            >
              {(close) => (
                <div className={styles.popoverContent}>
                  <div className={styles.popoverTitle}>已加载的工程资源列表</div>
                  <div className={styles.fileList}>
                    {session.files.map((f) => (
                      <div key={f.relativePath} className={styles.fileRow}>
                        <span className={styles.filePath} title={f.relativePath}>
                          {f.relativePath}
                        </span>
                        <span className={styles.fileRole}>{f.roleTag}</span>
                      </div>
                    ))}
                  </div>

                  {session.htmlCandidates.length > 1 && (
                    <div>
                      <div className={styles.popoverTitle}>切换入口页面：</div>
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
                          自动合并全部分页 ({session.orderedSlideHtmls.length} 页)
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
            <span>导入其他文件</span>
          </button>
        ) : (
          <button type="button" className={styles.rightLink} onClick={onOpenSpec}>
            HTML 编写规范
          </button>
        )}

        <button
          type="button"
          className={styles.rightLink}
          onClick={onOpenAbout}
          title={hasUpdateAvailable ? '发现新版本可更新' : '关于 SlideCraft'}
        >
          <span>关于</span>
          {hasUpdateAvailable && <span className={styles.updateDot} aria-label="发现新版本" />}
        </button>
      </div>
    </header>
  );
};
