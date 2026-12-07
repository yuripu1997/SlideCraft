import React, { useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { workspaceApi } from '../../../api/workspaceApi';
import { Button } from '../../ui/Button/Button';
import styles from './SpecDialog.module.css';

interface SpecDialogProps {
  open: boolean;
  onClose: () => void;
}

export const SpecDialog: React.FC<SpecDialogProps> = ({ open, onClose }) => {
  const [markdown, setMarkdown] = useState<string>('正在读取编写规范...');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    workspaceApi
      .getSpecMarkdown()
      .then((res) => setMarkdown(res.promptMarkdown))
      .catch(() => setMarkdown('无法加载规范内容，请稍后重试。'));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard denial
    }
  };

  return (
    <div className={styles.backdrop} onClick={onClose}>
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label="HTML 幻灯片编写规范"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.header}>
          <div className={styles.titleGroup}>
            <h2 className={styles.title}>HTML 幻灯片编写规范</h2>
            <p className={styles.subtitle}>
              在生成网页幻灯片时附带此规范，可获得最佳的可编辑还原效果
            </p>
          </div>
          <div className={styles.headerActions}>
            <Button variant="secondary" size="sm" onClick={handleCopy}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? '已复制' : '复制规范'}</span>
            </Button>
            <button
              type="button"
              className={styles.closeBtn}
              aria-label="关闭窗口"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className={styles.body}>
          <pre className={styles.codeBlock}>{markdown}</pre>
        </div>
      </div>
    </div>
  );
};
