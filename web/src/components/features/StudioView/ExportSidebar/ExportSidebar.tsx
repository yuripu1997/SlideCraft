import React from 'react';
import { workspaceApi } from '../../../../api/workspaceApi';
import type { StreamProgressState } from '../../../../hooks/useCompileJobStream';
import type { ExportPreferences } from '../../../../hooks/useWorkspaceController';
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
        <h2 className={styles.sectionTitle}>导出设置</h2>
        <div className={styles.kvList}>
          <div className={styles.kvRow}>
            <span className={styles.kvLabel}>画布尺寸</span>
            <span className={`${styles.kvValue} ${styles.kvMono}`}>
              16:9 ({widthPx}×{heightPx})
            </span>
          </div>

          <div className={styles.kvRow}>
            <span className={styles.kvLabel}>导出页数</span>
            <span className={styles.kvValue}>
              {checkedCount} 页 (共 {totalCount} 页)
            </span>
          </div>

          {discovery.strippedChromeCount > 0 && (
            <div className={styles.kvRow}>
              <span className={styles.kvLabel}>网页翻页条</span>
              <span className={styles.kvValue}>
                <span>
                  {prefs.stripPlayerChrome
                    ? `已自动清理 ${discovery.strippedChromeCount} 处`
                    : '保留原网页控件'}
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
                  {prefs.stripPlayerChrome ? '恢复' : '清理'}
                </button>
              </span>
            </div>
          )}

          {overrideCount > 0 && (
            <div className={styles.kvRow}>
              <span className={styles.kvLabel}>元素微调</span>
              <span className={styles.kvValue}>已自定义 {overrideCount} 处</span>
            </div>
          )}
        </div>
      </div>

      <div className={styles.section}>
        <div className={styles.switchList}>
          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <div className={styles.switchTitle}>保留入场与平滑切换动画</div>
              <div className={styles.switchDesc}>
                还原网页元素进入动效与跨页平滑过渡
              </div>
            </div>
            <Switch
              checked={prefs.keepAnimationsAndMorph}
              ariaLabel="保留入场与平滑切换动画"
              onChange={(checked) =>
                onChangePrefs((p) => ({ ...p, keepAnimationsAndMorph: checked }))
              }
            />
          </div>

          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <div className={styles.switchTitle}>自动组合卡片背景与文字</div>
              <div className={styles.switchDesc}>
                在 PowerPoint 中可整体拖拽卡片模块
              </div>
            </div>
            <Switch
              checked={prefs.groupCardElements}
              ariaLabel="自动组合卡片背景与文字"
              onChange={(checked) =>
                onChangePrefs((p) => ({ ...p, groupCardElements: checked }))
              }
            />
          </div>

          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <div className={styles.switchTitle}>图表与公式转为可编辑对象</div>
              <div className={styles.switchDesc}>
                支持在演示文稿中直接双击修改数据与公式
              </div>
            </div>
            <Switch
              checked={prefs.nativeChartAndMath}
              ariaLabel="图表与公式转为可编辑对象"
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
          {streamState.active ? '正在生成 PowerPoint...' : '导出 PowerPoint (.pptx)'}
        </Button>

        {compiled && !streamState.active && (
          <div className={styles.readyBar}>
            <span className={styles.readyMeta}>
              {Math.max(1, Math.round(compiled.pptxSizeBytes / 1024))} KB ·{' '}
              {(compiled.elapsedMs / 1000).toFixed(1)}s
            </span>
            <a
              className={styles.downloadLink}
              href={workspaceApi.buildDownloadUrl(sessionId)}
            >
              重新下载 .pptx
            </a>
          </div>
        )}
      </div>

      <div className={styles.diagWrap}>
        <Collapsible title="查看解析诊断详情">
          {!compiled || !totals ? (
            <div className={styles.diagEmpty}>
              执行导出或打开元素微调后，此处将展示本次转换的可编辑还原度与元素统计。
            </div>
          ) : (
            <div className={styles.diagList}>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>可编辑文本还原率</span>
                <span className={styles.diagVal}>
                  {compiled.audit.nativeEditableCharRatePct}%
                </span>
              </div>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>演示文稿结构校验</span>
                <span className={styles.diagValOk}>
                  {compiled.audit.validOoxmlStructure ? '通过' : '存在警告'}
                </span>
              </div>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>可编辑文本框</span>
                <span className={styles.diagVal}>{totals.textBoxes} 处</span>
              </div>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>卡片组合模块</span>
                <span className={styles.diagVal}>{totals.groups} 组</span>
              </div>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>原生图表与公式</span>
                <span className={styles.diagVal}>
                  {totals.charts + totals.math} 处
                </span>
              </div>
              <div className={styles.diagRow}>
                <span className={styles.diagKey}>高清矢量图形</span>
                <span className={styles.diagVal}>{totals.svgs} 处</span>
              </div>
            </div>
          )}
        </Collapsible>
      </div>
    </aside>
  );
};
