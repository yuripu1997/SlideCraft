import { useEffect, useRef, useState } from 'react';
import { CompileJobParams, workspaceApi } from '../api/workspaceApi';
import { getActiveMessages } from '../i18n/LocaleContext';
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
    const m = getActiveMessages().stream;
    unsubscribeRef.current?.();
    setStreamState({
      active: true,
      percent: 6,
      detail: m.starting,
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
            detail: getActiveMessages().stream.completed,
            error: null,
          });
          onCompleted(ev.result, triggerDownload);
        } else if (ev.status === 'failed') {
          setStreamState({
            active: false,
            percent: 0,
            detail: '',
            error: ev.error || getActiveMessages().stream.failed,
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
