import React, { useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { workspaceApi } from '../../../api/workspaceApi';
import { useI18n } from '../../../i18n/LocaleContext';
import { Button } from '../../ui/Button/Button';
import styles from './SpecDialog.module.css';

interface SpecDialogProps {
  open: boolean;
  onClose: () => void;
}

export const SpecDialog: React.FC<SpecDialogProps> = ({ open, onClose }) => {
  const { t } = useI18n();
  const [markdown, setMarkdown] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMarkdown(t.specDialog.loading);
    workspaceApi
      .getSpecMarkdown()
      .then((res) => setMarkdown(res.promptMarkdown))
      .catch(() => setMarkdown(t.specDialog.loadError));
  }, [open, t.specDialog.loading, t.specDialog.loadError]);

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
        aria-label={t.specDialog.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.header}>
          <div className={styles.titleGroup}>
            <h2 className={styles.title}>{t.specDialog.title}</h2>
            <p className={styles.subtitle}>{t.specDialog.subtitle}</p>
          </div>
          <div className={styles.headerActions}>
            <Button variant="secondary" size="sm" onClick={handleCopy}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? t.specDialog.copiedBtn : t.specDialog.copyBtn}</span>
            </Button>
            <button
              type="button"
              className={styles.closeBtn}
              aria-label={t.specDialog.closeAria}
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
