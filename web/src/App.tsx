import React, { useCallback, useEffect, useState } from 'react';
import styles from './App.module.css';
import { AboutDialog } from './components/features/AboutDialog/AboutDialog';
import { AppHeader } from './components/features/AppHeader/AppHeader';
import { ImportView } from './components/features/ImportView/ImportView';
import { SpecDialog } from './components/features/SpecDialog/SpecDialog';
import { StudioView } from './components/features/StudioView/StudioView';
import { useWorkspaceController } from './hooks/useWorkspaceController';
import {
  checkForGithubUpdate,
  UpdateCheckResult,
} from './services/updateChecker';

export const App: React.FC = () => {
  const {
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
  } = useWorkspaceController();

  const [aboutDialogOpen, setAboutDialogOpen] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const runUpdateCheck = useCallback(async () => {
    setCheckingUpdate(true);
    try {
      const res = await checkForGithubUpdate();
      setUpdateResult(res);
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  // Silent non-blocking check on startup so users on older releases see the subtle update dot
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runUpdateCheck();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [runUpdateCheck]);

  const handleOpenAbout = () => {
    setAboutDialogOpen(true);
    if (!updateResult && !checkingUpdate) {
      void runUpdateCheck();
    }
  };

  const isStudio = Boolean(stage === 'studio' && session && discovery);

  return (
    <div className={styles.appShell}>
      <AppHeader
        isStudio={isStudio}
        session={session}
        discovery={discovery}
        onBackToImport={resetToImport}
        onSwitchEntry={handleSwitchEntryHtml}
        onOpenSpec={() => setSpecDialogOpen(true)}
        onOpenAbout={handleOpenAbout}
        hasUpdateAvailable={updateResult?.status === 'update-available'}
      />

      {isStudio && session && discovery ? (
        <StudioView
          session={session}
          discovery={discovery}
          slideOrder={slideOrder}
          onChangeSlideOrder={setSlideOrder}
          activeSlideIdx={activeSlideIdx}
          onSelectSlide={setActiveSlideIdx}
          canvasMode={canvasMode}
          onSwitchCanvasMode={handleSwitchCanvasMode}
          prefs={prefs}
          onChangePrefs={setPrefs}
          compiled={compiled}
          elementOverrides={elementOverrides}
          onApplyOverride={applyElementOverride}
          streamState={streamState}
          onExport={triggerExportPptx}
        />
      ) : (
        <ImportView onSessionReady={enterStudioWithSession} />
      )}

      <SpecDialog
        open={specDialogOpen}
        onClose={() => setSpecDialogOpen(false)}
      />

      <AboutDialog
        open={aboutDialogOpen}
        onClose={() => setAboutDialogOpen(false)}
        updateResult={updateResult}
        checkingUpdate={checkingUpdate}
        onCheckUpdate={() => void runUpdateCheck()}
      />
    </div>
  );
};

export default App;
