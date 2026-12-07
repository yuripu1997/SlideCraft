import React, { useEffect, useRef, useState } from 'react';
import styles from './Popover.module.css';

interface PopoverProps {
  trigger: (open: boolean, toggle: () => void) => React.ReactNode;
  children: (close: () => void) => React.ReactNode;
}

export const Popover: React.FC<PopoverProps> = ({ trigger, children }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  return (
    <div className={styles.wrapper} ref={rootRef}>
      {trigger(open, () => setOpen((v) => !v))}
      {open && <div className={styles.menu}>{children(() => setOpen(false))}</div>}
    </div>
  );
};
