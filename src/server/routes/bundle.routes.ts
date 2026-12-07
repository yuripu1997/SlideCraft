import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {
  DiscoverRequestDto,
  UploadEntriesRequestDto,
  UploadZipRequestDto,
} from '../dto/api.types.js';
import { WorkspaceService } from '../services/workspace.service.js';
import { readJsonRequest, sendJsonResponse } from '../utils/http-helpers.js';

export async function handleBundleRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  workspaceService: WorkspaceService,
  workspaceRoot: string
): Promise<boolean> {
  if (req.method === 'GET' && pathname === '/api/samples') {
    sendJsonResponse(res, 200, { samples: workspaceService.listBuiltinSamples() });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/spec') {
    const specPath = path.join(workspaceRoot, 'spec', 'ai-slide-system-prompt.md');
    let promptMarkdown = '';
    try {
      promptMarkdown = await fs.readFile(specPath, 'utf-8');
    } catch {
      promptMarkdown = '# AI Slide Prompt Guide';
    }
    sendJsonResponse(res, 200, { promptMarkdown });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/upload/sample') {
    const { sampleId } = await readJsonRequest<{ sampleId: string }>(req);
    const result = await workspaceService.createFromBuiltinSample(sampleId);
    sendJsonResponse(res, 200, result);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/upload/zip') {
    const dto = await readJsonRequest<UploadZipRequestDto>(req);
    const result = await workspaceService.createFromZipUpload(dto.bundleName, dto.zipBase64);
    sendJsonResponse(res, 200, result);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/upload/entries') {
    const dto = await readJsonRequest<UploadEntriesRequestDto>(req);
    const result = await workspaceService.createFromEntriesUpload(dto.bundleName, dto.entries);
    sendJsonResponse(res, 200, result);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/discover') {
    const dto = await readJsonRequest<DiscoverRequestDto>(req);
    const discovery = await workspaceService.reDiscoverEntry(
      dto.sessionId,
      dto.overrideEntryHtml
    );
    sendJsonResponse(res, 200, { discovery });
    return true;
  }

  return false;
}
