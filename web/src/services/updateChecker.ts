import { openUrl } from '@tauri-apps/plugin-opener';
import { isTauriDesktop } from '../api/tauriRuntime';
import { APP_META } from '../config/appMeta';

export interface UpdateCheckResult {
  status: 'up-to-date' | 'update-available' | 'error';
  currentVersion: string;
  latestVersion?: string;
  releaseName?: string;
  releaseNotes?: string;
  releaseUrl?: string;
  publishedAt?: string;
  errorMessage?: string;
}

function parseSemver(raw: string): [number, number, number] {
  const clean = raw.trim().replace(/^v/i, '').split('-')[0];
  const parts = clean.split('.').map((p) => parseInt(p, 10));
  return [
    Number.isFinite(parts[0]) ? parts[0] : 0,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0,
  ];
}

/**
 * Returns > 0 if `latest` is strictly newer than `current`, 0 if equal, < 0 if older.
 */
export function compareSemver(latest: string, current: string): number {
  const [lMaj, lMin, lPat] = parseSemver(latest);
  const [cMaj, cMin, cPat] = parseSemver(current);
  if (lMaj !== cMaj) return lMaj - cMaj;
  if (lMin !== cMin) return lMin - cMin;
  return lPat - cPat;
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriDesktop()) {
    try {
      await openUrl(url);
      return;
    } catch {
      // fallback below
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function checkForGithubUpdate(): Promise<UpdateCheckResult> {
  const currentVersion = APP_META.version;
  try {
    const resp = await fetch(APP_META.latestReleaseApiUrl, {
      headers: {
        Accept: 'application/vnd.github+json',
      },
      cache: 'no-store',
    });

    if (resp.status === 404) {
      return {
        status: 'up-to-date',
        currentVersion,
        latestVersion: currentVersion,
        releaseUrl: APP_META.releasesUrl,
      };
    }

    if (!resp.ok) {
      return {
        status: 'error',
        currentVersion,
        errorMessage: `GitHub 接口返回状态码 ${resp.status}，请稍后再试`,
      };
    }

    const data = (await resp.json()) as {
      tag_name?: string;
      name?: string;
      body?: string;
      html_url?: string;
      published_at?: string;
    };

    const rawTag = (data.tag_name || '').trim();
    if (!rawTag) {
      return {
        status: 'up-to-date',
        currentVersion,
        latestVersion: currentVersion,
        releaseUrl: data.html_url || APP_META.releasesUrl,
      };
    }

    const normalizedLatest = rawTag.replace(/^v/i, '');
    const hasUpdate = compareSemver(normalizedLatest, currentVersion) > 0;

    return {
      status: hasUpdate ? 'update-available' : 'up-to-date',
      currentVersion,
      latestVersion: normalizedLatest,
      releaseName: data.name || rawTag,
      releaseNotes: (data.body || '').trim(),
      releaseUrl: data.html_url || APP_META.releasesUrl,
      publishedAt: data.published_at,
    };
  } catch {
    return {
      status: 'error',
      currentVersion,
      errorMessage: '无法连接 GitHub 检查更新，请确认当前网络状态',
    };
  }
}
