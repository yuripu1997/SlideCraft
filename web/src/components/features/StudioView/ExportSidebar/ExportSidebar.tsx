import React from 'react';
import { isTauriDesktop } from '../../../../api/tauriRuntime';
import { workspaceApi } from '../../../../api/workspaceApi';
import type { StreamProgressState } from '../../../../hooks/useCompileJobStream';
import type { ExportPreferences } from '../../../../hooks/useWorkspaceController';
import { useI18n } from '../../../../i18n/LocaleContext';
import type {
  BundleDiscoveryResult,
  CompileResultPayload,
} from '../../../../types/domain';
import { Button } from '../../../ui/Button/Button';
import { Collapsible } from '../../../ui/Collapsible/Collapsible';
import { Switch } from '../../../ui/Switch/Switch';
import styles from './ExportSidebar.module.css';

interface ExportSidebarProps {
  sessionId: string;
  discovery: BundleDiscoveryResult;
  checkedCount: number;
  totalCount: number;
  overrideCount: number;
  prefs: ExportPreferences;
  onChangePrefs: React.Dispatch<React.SetStateAction<ExportPreferences>>;
  streamState: StreamProgressState;
  compiled: CompileResultPayload | null;
  onExport: () => void;
}

export const ExportSidebar: React.FC<ExportSidebarProps> = ({
  sessionId,
  discovery,
  checkedCount,
  totalCount,
  overrideCount,
  prefs,
  onChangePrefs,
  streamState,
  compiled,
  onExport,
}) => {
  const { t } = useI18n();
  const firstSlide = discovery.slides[0];
  const widthPx = firstSlide?.widthPx || 1920;
  const heightPx = firstSlide?.heightPx || 1080;

  const totals = compiled
    ? compiled.audit.slides.reduce(
        (acc, s) => {
          acc.textBoxes += s.nativeTextBoxes;
          acc.charts += s.nativeCharts;
          acc.math += s.nativeMathEquations;
          acc.svgs += s.vectorSvgs;
          acc.groups += s.compositeGroups;
          acc.morphs += s.hasMorphTransition ? 1 : 0;
          return acc;
        },
        { textBoxes: 0, charts: 0, math: 0, svgs: 0, groups: 0, morphs: 0 }
      )
    : null;

  return (
    <aside className={styles.sidebar}>
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>{t.sidebar.exportSettingsTitle}</h2>
        <div className={styles.kvList}>
          <div className={styles.kvRow}>
            <span className={styles.kvLabel}>{t.sidebar.canvasSize}</span>
            <span className={`${styles.kvValue} ${styles.kvMono}`}>
              16:9 ({widthPx}×{heightPx})
            </span>
          </div>

          <div className={styles.kvRow}>
            <span className={styles.kvLabel}>{t.sidebar.exportSlides}</span>
            <span className={styles.kvValue}>
              {t.sidebar.exportSlidesVal(checkedCount, totalCount)}
            </span>
          </div>

          {discovery.strippedChromeCount > 0 && (
            <div className={styles.kvRow}>
              <span className={styles.kvLabel}>{t.sidebar.webChrome}</span>
              <span className={styles.kvValue}>
                <span>
                  {prefs.stripPlayerChrome
                    ? t.sidebar.webChromeStripped(discovery.strippedChromeCount)
                    : t.sidebar.webChromeKept}
                </span>
                <button
                  type="button"
                  className={styles.inlineLinkBtn}
                  onClick={() =>
                    onChangePrefs((p) => ({
                      ...p,
                      stripPlayerChrome: !p.stripPlayerChrome,
                    }))
                  }
                >
                  {prefs.stripPlayerChrome
                    ? t.sidebar.actionRestore
                    : t.sidebar.actionStrip}
                </button>
              </span>
            </div>
          )}

          {overrideCount > 0 && (
            <div className={styles.kvRow}>
              <span className={styles.kvLabel}>{t.sidebar.elementOverrides}</span>
              <span className={styles.kvValue}>
                {t.sidebar.elementOverridesVal(overrideCount)}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className={styles.section}>
        <div className={styles.switchList}>
          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <div className={styles.switchTitle}>{t.sidebar.keepAnimTitle}</div>
              <div className={styles.switchDesc}>{t.sidebar.keepAnimDesc}</div>
            </div>
            <Switch
              checked={prefs.keepAnimationsAndMorph}
              ariaLabel={t.sidebar.keepAnimTitle}
              onChange={(checked) =>
                onChangePrefs((p) => ({ ...p, keepAnimationsAndMorph: checked }))
              }
            />
          </div>

          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <div className={styles.switchTitle}>{t.sidebar.groupCardTitle}</div>
              <div className={styles.switchDesc}>{t.sidebar.groupCardDesc}</div>
            </div>
            <Switch
              checked={prefs.groupCardElements}
              ariaLabel={t.sidebar.groupCardTitle}
              onChange={(checked) =>
                onChangePrefs((p) => ({ ...p, groupCardElements: checked }))
              }
            />
          </div>

          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <div className={styles.switchTitle}>{t.sidebar.nativeChartMathTitle}</div>
              <div className={styles.switchDesc}>{t.sidebar.nativeChartMathDesc}</div>
            </div>
            <Switch
              checked={prefs.nativeChartAndMath}
              ariaLabel={t.sidebar.nativeChartMathTitle}
              onChange={(checked) =>
                onChangePrefs((p) => ({ ...p, nativeChartAndMath: checked }))
              }
            />
          </div>
        </div>
      </div>

      <div className={styles.actionSection}>
        {streamState.active && (
          <div className={styles.progressBox}>
            <div className={styles.progressTop}>
              <span className={styles.progressLabel} title={streamState.detail}>
                {streamState.detail}
              </span>
              <span className={styles.progressPct}>{streamState.percent}%</span>
            </div>
            <div className={styles.progressTrack}>
              <div
                className={styles.progressFill}
                style={{ width: `${Math.max(4, streamState.percent)}%` }}
              />
            </div>
          </div>
        )}

        {streamState.error && (
          <div className={styles.errorBox}>{streamState.error}</div>
        )}

        <Button
          variant="primary"
          fullWidth
          disabled={checkedCount === 0 || streamState.active}
          onClick={onExport}
        >
          {streamState.active ? t.sidebar.exportingBtn : t.sidebar.exportBtn}
        </Button>

        {compiled && !streamState.active && (
          <div className={styles.readyBar}>
            <span className={styles.readyMeta}>
              {Math.max(1, Math.round(compiled.pptxSizeBytes / 1024))} KB ·{' '}
              {(compiled.elapsedMs / 1000).toFixed(1)}s
            </span>
            {isTauriDesktop() ? (
              <button
                type="button"
                className={styles.inlineLinkBtn}
                onClick={() =>
                  void workspaceApi.exportPptxWithDialog(sessionId, compiled.filename)
                }
              >
                {t.sidebar.saveAgainLink}
              </button>
            ) : (
              <a
                className={styles.downloadLink}
                href={workspaceApi.buildDownloadUrl(sessionId)}
              >
                {t.sidebar.redownloadLink}
              </a>
            )}
          </div>
        )}
      </div>

      <div className={styles.diagWrap}>
        <Collapsible title={t.sidebar.diagTitle}>
          {!compiled || !totals ? (
            <div className={styles.diagEmpty}>{t.sidebar.diagEmpty}</div>
          ) : (
            <div className={styles.diagList}>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>{t.sidebar.diagEditableRate}</span>
                <span className={styles.diagVal}>
                  {compiled.audit.nativeEditableCharRatePct}%
                </span>
              </div>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>{t.sidebar.diagStructure}</span>
                <span className={styles.diagValOk}>
                  {compiled.audit.validOoxmlStructure
                    ? t.sidebar.diagStructureOk
                    : t.sidebar.diagStructureWarn}
                </span>
              </div>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>{t.sidebar.diagTextBoxes}</span>
                <span className={styles.diagVal}>
                  {t.sidebar.unitItems(totals.textBoxes)}
                </span>
              </div>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>{t.sidebar.diagGroups}</span>
                <span className={styles.diagVal}>
                  {t.sidebar.unitGroups(totals.groups)}
                </span>
              </div>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>{t.sidebar.diagChartsMath}</span>
                <span className={styles.diagVal}>
                  {t.sidebar.unitItems(totals.charts + totals.math)}
                </span>
              </div>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>{t.sidebar.diagSvgs}</span>
                <span className={styles.diagVal}>
                  {t.sidebar.unitItems(totals.svgs)}
                </span>
              </div>
            </div>
          )}
        </Collapsible>
      </div>
    </aside>
  );
};
