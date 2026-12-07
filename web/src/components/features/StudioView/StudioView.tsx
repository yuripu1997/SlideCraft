import React, { useMemo } from 'react';
import type { StreamProgressState } from '../../../hooks/useCompileJobStream';
import type {
  CanvasViewMode,
  ExportPreferences,
  SlideOrderItem,
} from '../../../hooks/useWorkspaceController';
import type {
  BundleDiscoveryResult,
  BundleSession,
  CompileResultPayload,
  ElementOverrideMode,
  InspectorSlide,
} from '../../../types/domain';
import { ExportSidebar } from './ExportSidebar/ExportSidebar';
import { SlideCanvas } from './SlideCanvas/SlideCanvas';
import { SlideFilmstrip } from './SlideFilmstrip/SlideFilmstrip';
import styles from './StudioView.module.css';

interface StudioViewProps {
  session: BundleSession;
  discovery: BundleDiscoveryResult;
  slideOrder: SlideOrderItem[];
  onChangeSlideOrder: (next: SlideOrderItem[]) => void;
  activeSlideIdx: number;
  onSelectSlide: (idx: number) => void;
  canvasMode: CanvasViewMode;
  onSwitchCanvasMode: (mode: CanvasViewMode) => void;
  prefs: ExportPreferences;
  onChangePrefs: React.Dispatch<React.SetStateAction<ExportPreferences>>;
  compiled: CompileResultPayload | null;
  elementOverrides: Record<string, ElementOverrideMode>;
  onApplyOverride: (targetKey: string, mode: ElementOverrideMode) => void;
  streamState: StreamProgressState;
  onExport: () => void;
}

export const StudioView: React.FC<StudioViewProps> = ({
  session,
  discovery,
  slideOrder,
  onChangeSlideOrder,
  activeSlideIdx,
  onSelectSlide,
  canvasMode,
  onSwitchCanvasMode,
  prefs,
  onChangePrefs,
  compiled,
  elementOverrides,
  onApplyOverride,
  streamState,
  onExport,
}) => {
  const safeSlideIdx = Math.min(
    Math.max(0, activeSlideIdx),
    Math.max(0, slideOrder.length - 1)
  );
  const currentOrderItem = slideOrder[safeSlideIdx];

  const currentDiscoveredSlide = useMemo(() => {
    if (!currentOrderItem) return discovery.slides[0];
    return (
      discovery.slides.find((s) => s.slideId === currentOrderItem.slideId) ||
      discovery.slides[0]
    );
  }, [currentOrderItem, discovery.slides]);

  // Map active slide order item to its corresponding compiled InspectorSlide index
  const activeInspectorSlide: InspectorSlide | null = useMemo(() => {
    if (!compiled || !currentOrderItem || !currentOrderItem.checked) return null;
    const checkedItems = slideOrder.filter((s) => s.checked);
    const compiledPosition = checkedItems.findIndex(
      (s) => s.slideId === currentOrderItem.slideId
    );
    if (compiledPosition < 0) return null;
    return compiled.slides[compiledPosition] || null;
  }, [compiled, currentOrderItem, slideOrder]);

  const checkedCount = slideOrder.filter((s) => s.checked).length;
  const overrideCount = Object.keys(elementOverrides).length;

  if (!currentDiscoveredSlide) {
    return null;
  }

  return (
    <div className={styles.studioLayout}>
      <SlideFilmstrip
        slides={discovery.slides}
        slideOrder={slideOrder}
        activeSlideIdx={safeSlideIdx}
        onSelectSlide={onSelectSlide}
        onChangeSlideOrder={onChangeSlideOrder}
      />

      <SlideCanvas
        sessionId={session.sessionId}
        slide={currentDiscoveredSlide}
        slidePosition={safeSlideIdx + 1}
        totalSlides={slideOrder.length}
        isSlideChecked={Boolean(currentOrderItem?.checked)}
        canvasMode={canvasMode}
        onSwitchMode={onSwitchCanvasMode}
        inspectorSlide={activeInspectorSlide}
        isProbingElements={streamState.active}
        elementOverrides={elementOverrides}
        onApplyOverride={onApplyOverride}
      />

      <ExportSidebar
        sessionId={session.sessionId}
        discovery={discovery}
        checkedCount={checkedCount}
        totalCount={slideOrder.length}
        overrideCount={overrideCount}
        prefs={prefs}
        onChangePrefs={onChangePrefs}
        streamState={streamState}
        compiled={compiled}
        onExport={onExport}
      />
    </div>
  );
};
