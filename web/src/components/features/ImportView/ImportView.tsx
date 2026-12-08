import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { stringToBase64 } from '../../../api/httpClient';
import { DesktopRuntimeInfo, isTauriDesktop } from '../../../api/tauriRuntime';
import { workspaceApi } from '../../../api/workspaceApi';
import { DroppedPayload, useFileDropReceiver } from '../../../hooks/useFileDropReceiver';
import { useI18n } from '../../../i18n/LocaleContext';
import type {
  BundleDiscoveryResult,
  BundleSession,
  SampleAttachment,
} from '../../../types/domain';
import { Button } from '../../ui/Button/Button';
import styles from './ImportView.module.css';

interface ImportViewProps {
  onSessionReady: (session: BundleSession, discovery: BundleDiscoveryResult) => void;
}

export const ImportView: React.FC<ImportViewProps> = ({ onSessionReady }) => {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'upload' | 'paste'>('upload');
  const [rawHtml, setRawHtml] = useState('');
  const [samples, setSamples] = useState<SampleAttachment[]>([]);
  const [busyStatus, setBusyStatus] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [runtimeInfo, setRuntimeInfo] = useState<DesktopRuntimeInfo | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    workspaceApi
      .getSamples()
      .then((res) => setSamples(res.samples))
      .catch(() => {});
    if (isTauriDesktop()) {
      workspaceApi
        .getRuntimeInfo()
        .then((info) => setRuntimeInfo(info))
        .catch(() => {});
    }
  }, []);

  const handleLocalPathImport = async (localPath: string) => {
    setErrorText(null);
    const label = localPath.split(/[\\/]/).filter(Boolean).pop() || localPath;
    setBusyStatus(t.importView.busyReadingLocal(label));
    try {
      const res = await workspaceApi.importLocalPath(localPath);
      onSessionReady(res.session, res.discovery);
    } catch (err: any) {
      setErrorText(typeof err === 'string' ? err : err?.message || t.importView.errLocalRead);
    } finally {
      setBusyStatus(null);
    }
  };

  const handleDroppedPayload = async (payload: DroppedPayload) => {
    setErrorText(null);
    setBusyStatus(t.importView.busyLoadingBundle(payload.bundleName));
    try {
      const res =
        payload.kind === 'zip'
          ? await workspaceApi.importZip(payload.bundleName, payload.zipBase64)
          : await workspaceApi.importEntries(payload.bundleName, payload.entries);
      onSessionReady(res.session, res.discovery);
    } catch (err: any) {
      setErrorText(typeof err === 'string' ? err : err?.message || t.importView.errParseFile);
    } finally {
      setBusyStatus(null);
    }
  };

  const {
    isDragOver,
    setIsDragOver,
    handleDrop,
    processSingleFileOrZip,
    processFileList,
  } = useFileDropReceiver(handleDroppedPayload, handleLocalPathImport);

  const handlePickFileClick = async () => {
    if (isTauriDesktop()) {
      const picked = await workspaceApi.pickLocalFile();
      if (picked) await handleLocalPathImport(picked);
      return;
    }
    fileInputRef.current?.click();
  };

  const handlePickFolderClick = async () => {
    if (isTauriDesktop()) {
      const picked = await workspaceApi.pickLocalFolder();
      if (picked) await handleLocalPathImport(picked);
      return;
    }
    folderInputRef.current?.click();
  };

  const handlePickBrowserClick = async () => {
    setErrorText(null);
    try {
      const picked = await workspaceApi.pickCustomBrowserExecutable();
      if (!picked) return;
      await workspaceApi.setBrowserPath(picked);
      const updated = await workspaceApi.getRuntimeInfo(true);
      setRuntimeInfo(updated);
    } catch (err: any) {
      setErrorText(typeof err === 'string' ? err : err?.message || t.importView.errSetBrowser);
    }
  };

  const handlePasteSubmit = async () => {
    if (!rawHtml.trim()) {
      setErrorText(t.importView.errEmptyPaste);
      return;
    }
    setErrorText(null);
    setBusyStatus(t.importView.busyParsingHtml);
    try {
      const res = await workspaceApi.importEntries('pasted-slides.html', [
        { relativePath: 'index.html', contentBase64: stringToBase64(rawHtml) },
      ]);
      onSessionReady(res.session, res.discovery);
    } catch (err: any) {
      setErrorText(typeof err === 'string' ? err : err?.message || t.importView.errParsePaste);
    } finally {
      setBusyStatus(null);
    }
  };

  const handleSampleClick = async (sample: SampleAttachment) => {
    setErrorText(null);
    setBusyStatus(t.importView.busyLoadingSample(sample.fileName));
    try {
      const res = await workspaceApi.importSample(sample.id);
      onSessionReady(res.session, res.discovery);
    } catch (err: any) {
      setErrorText(typeof err === 'string' ? err : err?.message || t.importView.errLoadSample);
    } finally {
      setBusyStatus(null);
    }
  };

  return (
    <main className={styles.stage}>
      <div className={styles.container}>
        <div>
          <h1 className={styles.heading}>{t.importView.heading}</h1>
          <p className={styles.subheading}>{t.importView.subheading}</p>
        </div>

        {runtimeInfo?.isDesktop && !runtimeInfo.browser && (
          <div className={styles.errorBar}>
            <span>{t.importView.browserMissingNotice}</span>{' '}
            <button
              type="button"
              onClick={() => void handlePickBrowserClick()}
              style={{
                marginLeft: 8,
                textDecoration: 'underline',
                fontWeight: 600,
                background: 'none',
                border: 'none',
                color: 'inherit',
                cursor: 'pointer',
              }}
            >
              {t.importView.pickBrowserBtn}
            </button>
          </div>
        )}

        {errorText && <div className={styles.errorBar}>{errorText}</div>}

        <section className={styles.card}>
          <div className={styles.tabBar}>
            <button
              type="button"
              className={`${styles.tab} ${activeTab === 'upload' ? styles.tabActive : ''}`}
              onClick={() => setActiveTab('upload')}
            >
              {t.importView.tabUpload}
            </button>
            <button
              type="button"
              className={`${styles.tab} ${activeTab === 'paste' ? styles.tabActive : ''}`}
              onClick={() => setActiveTab('paste')}
            >
              {t.importView.tabPaste}
            </button>
          </div>

          <div className={styles.cardBody}>
            {activeTab === 'upload' ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={handleDrop}
                className={`${styles.dropWell} ${isDragOver ? styles.dropWellActive : ''}`}
              >
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"
                    stroke="#141413"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M12 11v6M9.5 13.5 12 11l2.5 2.5"
                    stroke="#D94E28"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>

                <div>
                  <div className={styles.dropTitle}>{t.importView.dropTitle}</div>
                  <div className={styles.dropDesc}>{t.importView.dropDesc}</div>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".html,.htm,.zip"
                  className={styles.hiddenInput}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) processSingleFileOrZip(f);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={(el) => {
                    folderInputRef.current = el;
                    if (el) {
                      el.setAttribute('webkitdirectory', '');
                      el.setAttribute('directory', '');
                    }
                  }}
                  type="file"
                  multiple
                  className={styles.hiddenInput}
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    if (files.length > 0) {
                      const folderName =
                        (files[0] as any).webkitRelativePath?.split('/')[0] ||
                        'uploaded-folder';
                      processFileList(
                        files.map((f) => ({
                          file: f,
                          relPath: (f as any).webkitRelativePath || f.name,
                        })),
                        folderName
                      );
                    }
                    e.target.value = '';
                  }}
                />

                <div className={styles.btnRow}>
                  <Button
                    variant="primary"
                    disabled={Boolean(busyStatus)}
                    onClick={() => void handlePickFileClick()}
                  >
                    {t.importView.pickFileBtn}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={Boolean(busyStatus)}
                    onClick={() => void handlePickFolderClick()}
                  >
                    {t.importView.pickFolderBtn}
                  </Button>
                </div>
              </div>
            ) : (
              <div className={styles.codeBox}>
                <textarea
                  className={styles.codeInput}
                  value={rawHtml}
                  onChange={(e) => setRawHtml(e.target.value)}
                  placeholder={t.importView.pastePlaceholder}
                />
                <div className={styles.codeFooter}>
                  <Button
                    variant="primary"
                    disabled={Boolean(busyStatus)}
                    onClick={handlePasteSubmit}
                  >
                    {t.importView.pasteSubmitBtn}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {busyStatus && (
            <div className={styles.statusBar}>
              <Loader2 size={15} className={styles.spinner} />
              <span>{busyStatus}</span>
            </div>
          )}
        </section>

        {samples.length > 0 && (
          <section className={styles.sampleSection}>
            <div className={styles.sampleTitle}>{t.importView.sampleSectionTitle}</div>
            <div className={styles.sampleList}>
              {samples.map((s) => {
                const localized = t.importView.samples[s.id];
                const desc = localized?.description || s.description;
                const meta = localized?.metaLabel || s.metaLabel;
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={Boolean(busyStatus)}
                    className={styles.sampleRow}
                    onClick={() => handleSampleClick(s)}
                  >
                    <div className={styles.sampleLeft}>
                      <span className={styles.sampleFile}>{s.fileName}</span>
                      <span className={styles.sampleDesc}>{desc}</span>
                    </div>
                    <div className={styles.sampleRight}>
                      <span className={styles.sampleMeta}>{meta}</span>
                      <span className={styles.sampleAction}>
                        {t.importView.sampleLoadAction}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </main>
  );
};
