import crypto from 'node:crypto';
import http from 'node:http';
import {
  CompileJobProgressEventDto,
  CompileRequestDto,
  CompileResponseDto,
} from '../dto/api.types.js';
import { WorkspaceService } from './workspace.service.js';

interface CompileJobRecord {
  jobId: string;
  latestEvent: CompileJobProgressEventDto;
  subscribers: Set<http.ServerResponse>;
}

/**
 * Manages asynchronous compilation jobs and broadcasts real-time Server-Sent Events (SSE)
 * (`text/event-stream`) as Playwright probes each slide and compiles OOXML.
 */
export class CompileJobService {
  private readonly jobs = new Map<string, CompileJobRecord>();

  constructor(private readonly workspaceService: WorkspaceService) {}

  startCompileJob(dto: CompileRequestDto): { jobId: string } {
    const jobId = crypto.randomBytes(8).toString('hex');
    const initialEvent: CompileJobProgressEventDto = {
      jobId,
      status: 'running',
      stage: 'init',
      detail: '正在准备隔离沙箱与页面队列...',
      percent: 5,
    };

    const record: CompileJobRecord = {
      jobId,
      latestEvent: initialEvent,
      subscribers: new Set(),
    };
    this.jobs.set(jobId, record);

    // Run compilation asynchronously and stream page-by-page progress events
    this.workspaceService
      .compileSession(dto, (stage, detail, percent) => {
        this.emit(record, {
          jobId,
          status: 'running',
          stage,
          detail,
          percent: Math.min(98, Math.max(5, percent)),
        });
      })
      .then((result: CompileResponseDto) => {
        this.emit(record, {
          jobId,
          status: 'completed',
          stage: 'done',
          detail: '转换完成，正在触发下载',
          percent: 100,
          result,
        });
        this.closeAllSubscribers(record);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : '编译过程发生未知错误';
        this.emit(record, {
          jobId,
          status: 'failed',
          stage: 'error',
          detail: message,
          percent: record.latestEvent.percent,
          error: message,
        });
        this.closeAllSubscribers(record);
      });

    return { jobId };
  }

  subscribeToJobStream(jobId: string, req: http.IncomingMessage, res: http.ServerResponse): boolean {
    const record = this.jobs.get(jobId);
    if (!record) return false;

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    // Immediately push current state so late subscribers never miss completion
    this.writeSseFrame(res, record.latestEvent);

    if (record.latestEvent.status === 'completed' || record.latestEvent.status === 'failed') {
      res.end();
      return true;
    }

    record.subscribers.add(res);
    req.on('close', () => {
      record.subscribers.delete(res);
    });

    return true;
  }

  private emit(record: CompileJobRecord, event: CompileJobProgressEventDto): void {
    record.latestEvent = event;
    for (const sub of record.subscribers) {
      this.writeSseFrame(sub, event);
    }
  }

  private writeSseFrame(res: http.ServerResponse, payload: CompileJobProgressEventDto): void {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  }

  private closeAllSubscribers(record: CompileJobRecord): void {
    for (const sub of record.subscribers) {
      sub.end();
    }
    record.subscribers.clear();
  }
}
