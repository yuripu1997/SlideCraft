import http from 'node:http';
import path from 'node:path';
import { BundleSandboxManager } from '../bundle/bundle-manager.js';
import { handleBundleRoutes } from './routes/bundle.routes.js';
import { handleCompileRoutes } from './routes/compile.routes.js';
import { CompileJobService } from './services/compile-job.service.js';
import { WorkspaceService } from './services/workspace.service.js';
import { sendErrorResponse, serveStaticSpa } from './utils/http-helpers.js';

export interface PlatformServerOptions {
  port?: number;
  workspaceRoot?: string;
  fixturesDir?: string;
  webDistDir?: string;
}

export async function startPlatformServer(
  opts: PlatformServerOptions = {}
): Promise<http.Server> {
  const port = opts.port ?? 4321;
  const workspaceRoot = opts.workspaceRoot ?? process.cwd();
  const fixturesDir = opts.fixturesDir ?? path.resolve(workspaceRoot, 'fixtures');
  const webDistDir = opts.webDistDir ?? path.resolve(workspaceRoot, 'web', 'dist');
  const sandboxBaseOrigin = `http://127.0.0.1:${port}`;

  const sandboxManager = new BundleSandboxManager();
  const workspaceService = new WorkspaceService(
    sandboxManager,
    fixturesDir,
    sandboxBaseOrigin
  );
  const compileJobService = new CompileJobService(workspaceService);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', sandboxBaseOrigin);
      const { pathname } = url;

      if (req.method === 'GET' && pathname.startsWith('/sandbox/')) {
        const rest = pathname.slice('/sandbox/'.length);
        const idx = rest.indexOf('/');
        const sessionId = idx >= 0 ? rest.slice(0, idx) : rest;
        const subPath = idx >= 0 ? rest.slice(idx + 1) : '';
        const ok = await sandboxManager.serveSandboxRequest(
          sessionId,
          subPath,
          res,
          workspaceRoot
        );
        if (!ok) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Sandbox resource not found');
        }
        return;
      }

      if (pathname.startsWith('/api/')) {
        const handledBundle = await handleBundleRoutes(
          req,
          res,
          pathname,
          workspaceService,
          workspaceRoot
        );
        if (handledBundle) return;

        const handledCompile = await handleCompileRoutes(
          req,
          res,
          pathname,
          workspaceService,
          compileJobService
        );
        if (handledCompile) return;

        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: `API endpoint not found: ${pathname}` }));
        return;
      }

      await serveStaticSpa(webDistDir, pathname, res);
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  await new Promise<void>((resolve) => server.listen(port, resolve));
  return server;
}
