import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

const MAX_BODY_BYTES = 120 * 1024 * 1024; // 120 MB max bundle upload

export async function readJsonRequest<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new HttpError(413, '上传文件体积超过上限 (120 MB)');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf-8');
  if (!raw.trim()) {
    throw new HttpError(400, '请求体不能为空');
  }

  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(400, '无效的 JSON 请求格式');
  }
}

export function sendJsonResponse<T>(
  res: http.ServerResponse,
  statusCode: number,
  payload: T
): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function sendErrorResponse(res: http.ServerResponse, err: unknown): void {
  const statusCode = err instanceof HttpError ? err.statusCode : 500;
  const message = err instanceof Error ? err.message : '服务器内部异常';
  sendJsonResponse(res, statusCode, { error: message });
}

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

/**
 * Serves compiled Vite React SPA assets from `web/dist` with proper MIME types and SPA index fallback.
 */
export async function serveStaticSpa(
  distDir: string,
  pathname: string,
  res: http.ServerResponse
): Promise<void> {
  const normalized = path.posix.normalize(pathname).replace(/^\/+/, '');
  const candidate = path.resolve(distDir, normalized || 'index.html');

  if (candidate.startsWith(distDir + path.sep) || candidate === path.join(distDir, 'index.html')) {
    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        const content = await fs.readFile(candidate);
        const isHashedAsset = normalized.startsWith('assets/');
        res.writeHead(200, {
          'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
          'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
        });
        res.end(content);
        return;
      }
    } catch {
      // Fallback to SPA index.html for client-side routes
    }
  }

  const indexPath = path.join(distDir, 'index.html');
  try {
    const html = await fs.readFile(indexPath);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
    res.end(html);
  } catch {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Frontend build missing. Run `npm run build:web` first.');
  }
}
