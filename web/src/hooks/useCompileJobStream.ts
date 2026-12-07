import { useEffect, useRef, useState } from 'react';
import { CompileJobParams, workspaceApi } from '../api/workspaceApi';
import type { CompileResultPayload } from '../types/domain';

export interface StreamProgressState {
  active: boolean;
  percent: number;
  detail: string;
  error: string | null;
}

export function useCompileJobStream(
  onCompleted: (result: CompileResultPayload, triggerDownload: boolean) => void
) {
  const [streamState, setStreamState] = useState<StreamProgressState>({
    active: false,
    percent: 0,
    detail: '',
    error: null,
  });

  const unsubscribeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      unsubscribeRef.current?.();
    };
  }, []);

  const runCompileJob = async (params: CompileJobParams, triggerDownload = true) => {
    unsubscribeRef.current?.();
    setStreamState({
      active: true,
      percent: 6,
      detail: '正在启动转换任务...',
      error: null,
    });

    unsubscribeRef.current = workspaceApi.runCompileStream(
      params,
      (ev) => {
        if (ev.status === 'running') {
          setStreamState({
            active: true,
            percent: ev.percent,
            detail: ev.detail,
            error: null,
          });
        } else if (ev.status === 'completed' && ev.result) {
          setStreamState({
            active: false,
            percent: 100,
            detail: '已生成 PowerPoint 文件',
            error: null,
          });
          onCompleted(ev.result, triggerDownload);
        } else if (ev.status === 'failed') {
          setStreamState({
            active: false,
            percent: 0,
            detail: '',
            error: ev.error || '转换失败',
          });
        }
      },
      (errMsg) => {
        setStreamState({
          active: false,
          percent: 0,
          detail: '',
          error: errMsg,
        });
      }
    );
  };

  return {
    streamState,
    runCompileJob,
  };
}
