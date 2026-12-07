import { useCallback, useEffect, useState } from 'react';
import { workspaceApi } from '../api/workspaceApi';
import type {
  BundleDiscoveryResult,
  BundleSession,
  CompileResultPayload,
  ElementOverrideMode,
} from '../types/domain';
import { useCompileJobStream } from './useCompileJobStream';

export type CanvasViewMode = 'preview' | 'inspect' | 'live';

export interface SlideOrderItem {
  slideId: string;
  checked: boolean;
}

export interface ExportPreferences {
  stripPlayerChrome: boolean;
  keepAnimationsAndMorph: boolean;
  groupCardElements: boolean;
  nativeChartAndMath: boolean;
}

export function useWorkspaceController() {
  const [stage, setStage] = useState<'import' | 'studio'>('import');
  const [session, setSession] = useState<BundleSession | null>(null);
  const [discovery, setDiscovery] = useState<BundleDiscoveryResult | null>(null);
  const [slideOrder, setSlideOrder] = useState<SlideOrderItem[]>([]);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [canvasMode, setCanvasMode] = useState<CanvasViewMode>('preview');
  const [prefs, setPrefs] = useState<ExportPreferences>({
    stripPlayerChrome: true,
    keepAnimationsAndMorph: true,
    groupCardElements: true,
    nativeChartAndMath: true,
  });
  const [compiled, setCompiled] = useState<CompileResultPayload | null>(null);
  const [elementOverrides, setElementOverrides] = useState<Record<string, ElementOverrideMode>>({});
  const [specDialogOpen, setSpecDialogOpen] = useState(false);

  const handleCompileFinished = useCallback(
    (result: CompileResultPayload, shouldDownload: boolean) => {
      setCompiled(result);
      if (shouldDownload && session) {
        void workspaceApi.exportPptxWithDialog(session.sessionId, result.filename);
      }
    },
    [session]
  );

  const { streamState, runCompileJob } = useCompileJobStream(handleCompileFinished);

  const enterStudioWithSession = (
    nextSession: BundleSession,
    nextDiscovery: BundleDiscoveryResult
  ) => {
    setSession(nextSession);
    setDiscovery(nextDiscovery);
    setSlideOrder(nextDiscovery.slides.map((s) => ({ slideId: s.slideId, checked: true })));
    setActiveSlideIdx(0);
    setCanvasMode('preview');
    setCompiled(null);
    setElementOverrides({});
    setStage('studio');
  };

  const resetToImport = () => {
    setStage('import');
  };

  const buildCompileParams = (currentSession: BundleSession) => {
    const selectedIds = slideOrder.filter((s) => s.checked).map((s) => s.slideId);
    return {
      sessionId: currentSession.sessionId,
      selectedSlideIds: selectedIds,
      stripPlayerChrome: prefs.stripPlayerChrome,
      enableGroups: prefs.groupCardElements,
      enableAnimations: prefs.keepAnimationsAndMorph,
      enableMorph: prefs.keepAnimationsAndMorph,
      elementOverrides,
    };
  };

  const triggerExportPptx = async () => {
    if (!session) return;
    await runCompileJob(buildCompileParams(session), true);
  };

  const handleSwitchCanvasMode = async (nextMode: CanvasViewMode) => {
    setCanvasMode(nextMode);
    // If user opens Element Inspect before exporting, run background element extraction once
    if (nextMode === 'inspect' && !compiled && session && !streamState.active) {
      await runCompileJob(buildCompileParams(session), false);
    }
  };

  const handleSwitchEntryHtml = async (entryHtml: string) => {
    if (!session) return;
    const res = await workspaceApi.switchEntryHtml(
      session.sessionId,
      entryHtml || undefined
    );
    setDiscovery(res.discovery);
    setSlideOrder(res.discovery.slides.map((s) => ({ slideId: s.slideId, checked: true })));
    setActiveSlideIdx(0);
    setCompiled(null);
  };

  const applyElementOverride = async (targetKey: string, mode: ElementOverrideMode) => {
    if (!session) return;
    const nextOverrides = { ...elementOverrides };
    if (mode === 'auto') delete nextOverrides[targetKey];
    else nextOverrides[targetKey] = mode;
    setElementOverrides(nextOverrides);

    if (compiled) {
      const updated = await workspaceApi.updateElementOverrides(
        session.sessionId,
        nextOverrides
      );
      setCompiled((prev) =>
        prev
          ? {
              ...prev,
              pptxSizeBytes: updated.pptxSizeBytes,
              audit: updated.audit,
            }
          : prev
      );
    }
  };

  // Keyboard ArrowUp / ArrowDown navigation inside Studio
  useEffect(() => {
    if (stage !== 'studio') return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveSlideIdx((i) => Math.min(slideOrder.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveSlideIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stage, slideOrder.length]);

  return {
    stage,
    session,
    discovery,
    slideOrder,
    setSlideOrder,
    activeSlideIdx,
    setActiveSlideIdx,
    canvasMode,
    handleSwitchCanvasMode,
    prefs,
    setPrefs,
    compiled,
    elementOverrides,
    applyElementOverride,
    streamState,
    enterStudioWithSession,
    resetToImport,
    triggerExportPptx,
    handleSwitchEntryHtml,
    specDialogOpen,
    setSpecDialogOpen,
  };
}
