import { Channel, invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import type {
  BundleDiscoveryResult,
  BundleSession,
  CompileResultPayload,
  CompileStreamEvent,
  DeckAuditReport,
  ElementOverrideMode,
  SampleAttachment,
} from '../types/domain';
import { httpJson } from './httpClient';
import { getActiveMessages } from '../i18n/LocaleContext';
import {
  DesktopBrowserInfo,
  DesktopRuntimeInfo,
  fetchRuntimeInfo,
  isTauriDesktop,
} from './tauriRuntime';

export interface CompileJobParams {
  sessionId: string;
  selectedSlideIds: string[];
  stripPlayerChrome: boolean;
  enableGroups: boolean;
  enableAnimations: boolean;
  enableMorph: boolean;
  elementOverrides: Record<string, ElementOverrideMode>;
}

export interface SavedExportResult {
  savedPath: string;
  sizeBytes: number;
}

export const workspaceApi = {
  getRuntimeInfo(forceRefresh = false): Promise<DesktopRuntimeInfo> {
    return fetchRuntimeInfo(forceRefresh);
  },

  async setBrowserPath(path: string | null): Promise<DesktopBrowserInfo | null> {
    if (!isTauriDesktop()) return null;
    const info = await invoke<DesktopBrowserInfo | null>('set_browser_path', { path });
    await fetchRuntimeInfo(true);
    return info;
  },

  async pickCustomBrowserExecutable(): Promise<string | null> {
    if (!isTauriDesktop()) return null;
    const picked = await open({
      title: getActiveMessages().dialogs.pickBrowserTitle,
      multiple: false,
      directory: false,
    });
    return typeof picked === 'string' ? picked : null;
  },

  async pickLocalFile(): Promise<string | null> {
    if (!isTauriDesktop()) return null;
    const d = getActiveMessages().dialogs;
    const picked = await open({
      title: d.pickFileTitle,
      multiple: false,
      directory: false,
      filters: [{ name: d.pickFileFilterName, extensions: ['html', 'htm', 'zip'] }],
    });
    return typeof picked === 'string' ? picked : null;
  },

  async pickLocalFolder(): Promise<string | null> {
    if (!isTauriDesktop()) return null;
    const picked = await open({
      title: getActiveMessages().dialogs.pickFolderTitle,
      multiple: false,
      directory: true,
    });
    return typeof picked === 'string' ? picked : null;
  },

  getSamples(): Promise<{ samples: SampleAttachment[] }> {
    if (isTauriDesktop()) {
      return invoke('get_samples');
    }
    return httpJson('/api/samples');
  },

  getSpecMarkdown(): Promise<{ promptMarkdown: string }> {
    if (isTauriDesktop()) {
      return invoke('get_spec_markdown');
    }
    return httpJson('/api/spec');
  },

  importSample(
    sampleId: string
  ): Promise<{ session: BundleSession; discovery: BundleDiscoveryResult }> {
    if (isTauriDesktop()) {
      return invoke('import_sample', { sampleId });
    }
    return httpJson('/api/upload/sample', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sampleId }),
    });
  },

  importLocalPath(
    path: string
  ): Promise<{ session: BundleSession; discovery: BundleDiscoveryResult }> {
    if (!isTauriDesktop()) {
      return Promise.reject(new Error(getActiveMessages().dialogs.desktopOnlyError));
    }
    return invoke('import_local_path', { path });
  },

  importZip(
    bundleName: string,
    zipBase64: string
  ): Promise<{ session: BundleSession; discovery: BundleDiscoveryResult }> {
    if (isTauriDesktop()) {
      return invoke('import_zip', { bundleName, zipBase64 });
    }
    return httpJson('/api/upload/zip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bundleName, zipBase64 }),
    });
  },

  importEntries(
    bundleName: string,
    entries: Array<{ relativePath: string; contentBase64: string }>
  ): Promise<{ session: BundleSession; discovery: BundleDiscoveryResult }> {
    if (isTauriDesktop()) {
      return invoke('import_entries', { bundleName, entries });
    }
    return httpJson('/api/upload/entries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bundleName, entries }),
    });
  },

  switchEntryHtml(
    sessionId: string,
    overrideEntryHtml?: string
  ): Promise<{ discovery: BundleDiscoveryResult }> {
    if (isTauriDesktop()) {
      return invoke('switch_entry_html', {
        sessionId,
        overrideEntryHtml: overrideEntryHtml ?? null,
      });
    }
    return httpJson('/api/discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, overrideEntryHtml }),
    });
  },

  startCompileJob(params: CompileJobParams): Promise<{ jobId: string }> {
    return httpJson('/api/compile/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
  },

  subscribeJobEvents(
    jobId: string,
    onEvent: (ev: CompileStreamEvent) => void,
    onError: (msg: string) => void
  ): () => void {
    const es = new EventSource(`/api/compile/jobs/${jobId}/events`);
    es.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as CompileStreamEvent;
        onEvent(parsed);
        if (parsed.status === 'completed' || parsed.status === 'failed') {
          es.close();
        }
      } catch {
        // ignore malformed frame
      }
    };
    es.onerror = () => {
      es.close();
      onError(getActiveMessages().stream.disconnected);
    };
    return () => es.close();
  },

  /**
   * Unified streaming compile runner:
   * - In Tauri desktop: streams live progress over native Rust IPC Channel (zero HTTP/SSE overhead).
   * - In Web mode: starts HTTP compile job and subscribes via EventSource.
   */
  runCompileStream(
    params: CompileJobParams,
    onEvent: (ev: CompileStreamEvent) => void,
    onError: (msg: string) => void
  ): () => void {
    if (isTauriDesktop()) {
      let cancelled = false;
      const channel = new Channel<CompileStreamEvent>();
      channel.onmessage = (ev) => {
        if (!cancelled) onEvent(ev);
      };
      invoke<CompileResultPayload>('compile_stream', {
        params,
        onEvent: channel,
      }).catch((err: unknown) => {
        if (cancelled) return;
        const msg =
          typeof err === 'string'
            ? err
            : err instanceof Error
              ? err.message
              : getActiveMessages().stream.failed;
        onError(msg);
      });
      return () => {
        cancelled = true;
      };
    }

    let cancelled = false;
    let closeStream: (() => void) | null = null;
    this.startCompileJob(params)
      .then(({ jobId }) => {
        if (cancelled) return;
        closeStream = this.subscribeJobEvents(jobId, onEvent, onError);
      })
      .catch((err: any) => {
        if (!cancelled) {
          onError(err?.message || getActiveMessages().stream.createFailed);
        }
      });

    return () => {
      cancelled = true;
      closeStream?.();
    };
  },

  probeSlideElementsSync(params: CompileJobParams): Promise<CompileResultPayload> {
    return httpJson('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
  },

  updateElementOverrides(
    sessionId: string,
    elementOverrides: Record<string, ElementOverrideMode>
  ): Promise<{ pptxSizeBytes: number; audit: DeckAuditReport }> {
    if (isTauriDesktop()) {
      return invoke('update_element_overrides', { sessionId, elementOverrides });
    }
    return httpJson('/api/override', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, elementOverrides }),
    });
  },

  buildDownloadUrl(sessionId: string): string {
    return `/api/download/${sessionId}`;
  },

  async exportPptxWithDialog(
    sessionId: string,
    defaultFileName: string
  ): Promise<SavedExportResult | null> {
    if (!isTauriDesktop()) {
      window.location.href = this.buildDownloadUrl(sessionId);
      return null;
    }

    const d = getActiveMessages().dialogs;
    const destPath = await save({
      title: d.savePptxTitle,
      defaultPath: defaultFileName || 'slidecraft-deck.pptx',
      filters: [{ name: d.savePptxFilterName, extensions: ['pptx'] }],
    });
    if (!destPath) return null;

    const saved = await invoke<SavedExportResult>('export_pptx_to_file', {
      sessionId,
      destPath,
    });
    try {
      await revealItemInDir(saved.savedPath);
    } catch {
      // Non-fatal if Finder/Explorer reveal isn't available
    }
    return saved;
  },
};
