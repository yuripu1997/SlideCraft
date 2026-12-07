import React, { useEffect, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { bufferToBase64 } from '../api/httpClient';
import { isTauriDesktop } from '../api/tauriRuntime';

export type DroppedPayload =
  | { kind: 'zip'; bundleName: string; zipBase64: string }
  | {
      kind: 'entries';
      bundleName: string;
      entries: Array<{ relativePath: string; contentBase64: string }>;
    };

export function useFileDropReceiver(
  onPayload: (payload: DroppedPayload) => Promise<void>,
  onLocalPath?: (localPath: string) => Promise<void>
) {
  const [isDragOver, setIsDragOver] = useState(false);
  const onLocalPathRef = useRef(onLocalPath);
  onLocalPathRef.current = onLocalPath;

  // Native macOS/Windows Finder/Explorer drag-and-drop in Tauri 2 (zero Base64 overhead)
  useEffect(() => {
    if (!isTauriDesktop() || !onLocalPathRef.current) return;
    let active = true;
    let unlisten: (() => void) | null = null;

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (!active) return;
        const kind = event.payload.type;
        if (kind === 'enter' || kind === 'over') {
          setIsDragOver(true);
        } else if (kind === 'leave') {
          setIsDragOver(false);
        } else if (kind === 'drop') {
          setIsDragOver(false);
          const firstPath = event.payload.paths?.[0];
          if (firstPath && onLocalPathRef.current) {
            void onLocalPathRef.current(firstPath);
          }
        }
      })
      .then((fn) => {
        if (!active) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const processSingleFileOrZip = async (file: File) => {
    const base64 = bufferToBase64(await file.arrayBuffer());
    if (file.name.toLowerCase().endsWith('.zip')) {
      await onPayload({ kind: 'zip', bundleName: file.name, zipBase64: base64 });
    } else {
      await onPayload({
        kind: 'entries',
        bundleName: file.name,
        entries: [{ relativePath: file.name, contentBase64: base64 }],
      });
    }
  };

  const processFileList = async (
    items: Array<{ file: File; relPath: string }>,
    folderName: string
  ) => {
    const entries = await Promise.all(
      items.map(async (item) => ({
        relativePath: item.relPath,
        contentBase64: bufferToBase64(await item.file.arrayBuffer()),
      }))
    );
    await onPayload({ kind: 'entries', bundleName: folderName, entries });
  };

  const handleDrop = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragOver(false);

    // In Tauri desktop, native onDragDropEvent handles Finder/Explorer file paths directly.
    if (isTauriDesktop() && onLocalPathRef.current) {
      return;
    }

    const dtItems = Array.from(e.dataTransfer.items || []);
    if (dtItems.length > 0 && typeof (dtItems[0] as any).webkitGetAsEntry === 'function') {
      const fsEntries = dtItems
        .map((it) => (it as any).webkitGetAsEntry())
        .filter(Boolean);

      if (
        fsEntries.length === 1 &&
        fsEntries[0].isFile &&
        fsEntries[0].name.toLowerCase().endsWith('.zip')
      ) {
        const zipFile: File = await new Promise((res) => fsEntries[0].file(res));
        await processSingleFileOrZip(zipFile);
        return;
      }

      const collected: Array<{ file: File; relPath: string }> = [];
      const walk = async (entry: any, prefix: string): Promise<void> => {
        if (entry.isFile) {
          const f: File = await new Promise((res) => entry.file(res));
          collected.push({ file: f, relPath: `${prefix}${entry.name}` });
        } else if (entry.isDirectory) {
          const reader = entry.createReader();
          let batch: any[] = [];
          do {
            batch = await new Promise((res) => reader.readEntries(res));
            for (const ch of batch) {
              await walk(ch, `${prefix}${entry.name}/`);
            }
          } while (batch.length > 0);
        }
      };

      for (const en of fsEntries) {
        await walk(en, '');
      }
      if (collected.length > 0) {
        await processFileList(collected, fsEntries[0].name || 'uploaded-folder');
        return;
      }
    }

    const firstFile = e.dataTransfer.files?.[0];
    if (firstFile) {
      await processSingleFileOrZip(firstFile);
    }
  };

  return {
    isDragOver,
    setIsDragOver,
    handleDrop,
    processSingleFileOrZip,
    processFileList,
  };
}
