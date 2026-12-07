import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { stringToBase64 } from '../../../api/httpClient';
import { DesktopRuntimeInfo, isTauriDesktop } from '../../../api/tauriRuntime';
import { workspaceApi } from '../../../api/workspaceApi';
import { DroppedPayload, useFileDropReceiver } from '../../../hooks/useFileDropReceiver';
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
    setBusyStatus(`正在读取本地路径 ${label} 并识别幻灯片分页...`);
    try {
      const res = await workspaceApi.importLocalPath(localPath);
      onSessionReady(res.session, res.discovery);
    } catch (err: any) {
      setErrorText(typeof err === 'string' ? err : err?.message || '本地路径解析失败');
    } finally {
      setBusyStatus(null);
    }
  };

  const handleDroppedPayload = async (payload: DroppedPayload) => {
    setErrorText(null);
    setBusyStatus(`正在加载 ${payload.bundleName} 并识别幻灯片分页...`);
    try {
      const res =
        payload.kind === 'zip'
          ? await workspaceApi.importZip(payload.bundleName, payload.zipBase64)
          : await workspaceApi.importEntries(payload.bundleName, payload.entries);
      onSessionReady(res.session, res.discovery);
    } catch (err: any) {
      setErrorText(typeof err === 'string' ? err : err?.message || '文件解析失败');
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
      setErrorText(typeof err === 'string' ? err : err?.message || '设置浏览器路径失败');
    }
  };

  const handlePasteSubmit = async () => {
    if (!rawHtml.trim()) {
      setErrorText('请先输入或粘贴 HTML 代码');
      return;
    }
    setErrorText(null);
    setBusyStatus('正在渲染 HTML 源码并识别分页...');
    try {
      const res = await workspaceApi.importEntries('pasted-slides.html', [
        { relativePath: 'index.html', contentBase64: stringToBase64(rawHtml) },
      ]);
      onSessionReady(res.session, res.discovery);
    } catch (err: any) {
      setErrorText(err?.message || '源码解析失败');
    } finally {
      setBusyStatus(null);
    }
  };

  const handleSampleClick = async (sample: SampleAttachment) => {
    setErrorText(null);
    setBusyStatus(`正在载入 ${sample.fileName} ...`);
    try {
      const res = await workspaceApi.importSample(sample.id);
      onSessionReady(res.session, res.discovery);
    } catch (err: any) {
      setErrorText(err?.message || '加载示例失败');
    } finally {
      setBusyStatus(null);
    }
  };

  return (
    <main className={styles.stage}>
      <div className={styles.container}>
        <div>
          <h1 className={styles.heading}>将网页演示转换为可编辑 PowerPoint</h1>
          <p className={styles.subheading}>
            导入 HTML 文件、ZIP 工程压缩包或本地目录，自动加载样式脚本并识别分页。
          </p>
        </div>

        {runtimeInfo?.isDesktop && !runtimeInfo.browser && (
          <div className={styles.errorBar}>
            <span>
              未自动检测到本机 Chrome / Edge 浏览器内核，请安装 Chrome / Edge 或手动指定可执行文件。
            </span>{' '}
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
              手动指定浏览器路径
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
              上传文件或文件夹
            </button>
            <button
              type="button"
              className={`${styles.tab} ${activeTab === 'paste' ? styles.tabActive : ''}`}
              onClick={() => setActiveTab('paste')}
            >
              粘贴 HTML 代码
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
                  <div className={styles.dropTitle}>将文件或项目文件夹拖入此处</div>
                  <div className={styles.dropDesc}>
                    支持 .html 单文件、含 JS / CSS / 图片资源的 .zip 压缩包或本地目录
                  </div>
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
                    选择文件 (.html / .zip)
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={Boolean(busyStatus)}
                    onClick={() => void handlePickFolderClick()}
                  >
                    选择文件夹
                  </Button>
                </div>
              </div>
            ) : (
              <div className={styles.codeBox}>
                <textarea
                  className={styles.codeInput}
                  value={rawHtml}
                  onChange={(e) => setRawHtml(e.target.value)}
                  placeholder="在此粘贴完整的 HTML 幻灯片源码..."
                />
                <div className={styles.codeFooter}>
                  <Button
                    variant="primary"
                    disabled={Boolean(busyStatus)}
                    onClick={handlePasteSubmit}
                  >
                    解析代码并进入工作台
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
            <div className={styles.sampleTitle}>示例工程测试</div>
            <div className={styles.sampleList}>
              {samples.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  disabled={Boolean(busyStatus)}
                  className={styles.sampleRow}
                  onClick={() => handleSampleClick(s)}
                >
                  <div className={styles.sampleLeft}>
                    <span className={styles.sampleFile}>{s.fileName}</span>
                    <span className={styles.sampleDesc}>{s.description}</span>
                  </div>
                  <div className={styles.sampleRight}>
                    <span className={styles.sampleMeta}>{s.metaLabel}</span>
                    <span className={styles.sampleAction}>载入 →</span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
};
