import { invoke } from '@tauri-apps/api/core';

export interface DesktopBrowserInfo {
  name: string;
  path: string;
}

export interface DesktopRuntimeInfo {
  isDesktop: boolean;
  sandboxBaseUrl: string;
  browser: DesktopBrowserInfo | null;
  systemLocale?: string | null;
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

let cachedSandboxBaseUrl = '';
let inflightInfo: Promise<DesktopRuntimeInfo> | null = null;

export async function fetchRuntimeInfo(forceRefresh = false): Promise<DesktopRuntimeInfo> {
  if (!isTauriDesktop()) {
    return {
      isDesktop: false,
      sandboxBaseUrl: '',
      browser: null,
    };
  }
  if (!forceRefresh && inflightInfo) {
    return inflightInfo;
  }
  inflightInfo = invoke<DesktopRuntimeInfo>('get_runtime_info').then((info) => {
    cachedSandboxBaseUrl = info.sandboxBaseUrl || '';
    return info;
  });
  return inflightInfo;
}

export function getCachedSandboxBaseUrl(): string {
  return cachedSandboxBaseUrl;
}

export async function ensureSandboxBaseUrl(): Promise<string> {
  if (!isTauriDesktop()) return '';
  if (cachedSandboxBaseUrl) return cachedSandboxBaseUrl;
  const info = await fetchRuntimeInfo();
  return info.sandboxBaseUrl;
}
