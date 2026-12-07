import http from 'node:http';
import { CompileRequestDto, OverrideRequestDto } from '../dto/api.types.js';
import { CompileJobService } from '../services/compile-job.service.js';
import { WorkspaceService } from '../services/workspace.service.js';
import { HttpError, readJsonRequest, sendJsonResponse } from '../utils/http-helpers.js';

export async function handleCompileRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  workspaceService: WorkspaceService,
  compileJobService: CompileJobService
): Promise<boolean> {
  // Async Compile Job Creation (returns immediately with jobId for SSE progress streaming)
  if (req.method === 'POST' && pathname === '/api/compile/jobs') {
    const dto = await readJsonRequest<CompileRequestDto>(req);
    const job = compileJobService.startCompileJob(dto);
    sendJsonResponse(res, 202, job);
    return true;
  }

  // Server-Sent Events (SSE) Progress Stream: GET /api/compile/jobs/:jobId/events
  const sseMatch = pathname.match(/^\/api\/compile\/jobs\/([a-f0-9]+)\/events$/i);
  if (req.method === 'GET' && sseMatch) {
    const jobId = sseMatch[1];
    const subscribed = compileJobService.subscribeToJobStream(jobId, req, res);
    if (!subscribed) {
      throw new HttpError(404, '未找到对应的编译任务');
    }
    return true;
  }

  // Synchronous compile endpoint (kept for programmatic SDK / Inspector on-demand probe)
  if (req.method === 'POST' && pathname === '/api/compile') {
    const dto = await readJsonRequest<CompileRequestDto>(req);
    const response = await workspaceService.compileSession(dto);
    sendJsonResponse(res, 200, response);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/override') {
    const dto = await readJsonRequest<OverrideRequestDto>(req);
    const response = await workspaceService.applyOverrides(
      dto.sessionId,
      dto.elementOverrides
    );
    sendJsonResponse(res, 200, response);
    return true;
  }

  if (req.method === 'GET' && pathname.startsWith('/api/download/')) {
    const sessionId = pathname.slice('/api/download/'.length).trim();
    const { filename, buffer } = workspaceService.getDownloadablePptx(sessionId);
    res.writeHead(200, {
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"`,
      'Content-Length': buffer.byteLength,
    });
    res.end(buffer);
    return true;
  }

  return false;
}
