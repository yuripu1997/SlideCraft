import React from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { SlideOrderItem } from '../../../../hooks/useWorkspaceController';
import { useI18n } from '../../../../i18n/LocaleContext';
import type { DiscoveredSlidePreview } from '../../../../types/domain';
import styles from './SlideFilmstrip.module.css';

interface SlideFilmstripProps {
  slides: DiscoveredSlidePreview[];
  slideOrder: SlideOrderItem[];
  activeSlideIdx: number;
  onSelectSlide: (index: number) => void;
  onChangeSlideOrder: (next: SlideOrderItem[]) => void;
}

export const SlideFilmstrip: React.FC<SlideFilmstripProps> = ({
  slides,
  slideOrder,
  activeSlideIdx,
  onSelectSlide,
  onChangeSlideOrder,
}) => {
  const { t } = useI18n();
  const slideMap = new Map(slides.map((s) => [s.slideId, s]));
  const checkedCount = slideOrder.filter((s) => s.checked).length;
  const allChecked = checkedCount === slideOrder.length && slideOrder.length > 0;

  const handleToggleAll = () => {
    const target = !allChecked;
    onChangeSlideOrder(slideOrder.map((item) => ({ ...item, checked: target })));
  };

  const handleToggleSingle = (idx: number, e: React.MouseEvent | React.ChangeEvent) => {
    e.stopPropagation();
    const next = slideOrder.map((item, i) =>
      i === idx ? { ...item, checked: !item.checked } : item
    );
    onChangeSlideOrder(next);
  };

  const handleMove = (idx: number, delta: -1 | 1, e: React.MouseEvent) => {
    e.stopPropagation();
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= slideOrder.length) return;
    const next = [...slideOrder];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    onChangeSlideOrder(next);
    if (activeSlideIdx === idx) {
      onSelectSlide(targetIdx);
    } else if (activeSlideIdx === targetIdx) {
      onSelectSlide(idx);
    }
  };

  return (
    <aside className={styles.rail}>
      <div className={styles.header}>
        <span className={styles.headerTitle}>
          {t.filmstrip.headerTitle(checkedCount, slideOrder.length)}
        </span>
        <button type="button" className={styles.toggleAllBtn} onClick={handleToggleAll}>
          {allChecked ? t.filmstrip.deselectAll : t.filmstrip.selectAll}
        </button>
      </div>

      <div className={styles.list}>
        {slideOrder.map((orderItem, idx) => {
          const slide = slideMap.get(orderItem.slideId);
          if (!slide) return null;
          const isActive = idx === activeSlideIdx;
          const indexLabel = String(idx + 1).padStart(2, '0');
          const fallbackTitle = t.filmstrip.slideFallbackTitle(idx + 1);

          const cardClasses = [
            styles.card,
            isActive ? styles.cardActive : '',
            !orderItem.checked ? styles.cardUnchecked : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <div
              key={orderItem.slideId}
              role="button"
              tabIndex={0}
              className={cardClasses}
              onClick={() => onSelectSlide(idx)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectSlide(idx);
                }
              }}
            >
              <div className={styles.cardTop}>
                <div
                  className={styles.checkGroup}
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    className={styles.checkbox}
                    checked={orderItem.checked}
                    aria-label={t.filmstrip.selectSlideAria(idx + 1)}
                    onChange={(e) => handleToggleSingle(idx, e)}
                  />
                  <span className={styles.pageIndex}>{indexLabel}</span>
                </div>

                <div className={styles.reorderActions}>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    disabled={idx === 0}
                    title={t.filmstrip.moveUp}
                    onClick={(e) => handleMove(idx, -1, e)}
                  >
                    <ArrowUp size={12} />
                  </button>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    disabled={idx === slideOrder.length - 1}
                    title={t.filmstrip.moveDown}
                    onClick={(e) => handleMove(idx, 1, e)}
                  >
                    <ArrowDown size={12} />
                  </button>
                </div>
              </div>

              <div className={styles.thumbWrap}>
                <img
                  src={slide.thumbnailDataUrl}
                  alt={slide.title || fallbackTitle}
                  className={styles.thumbImg}
                />
              </div>

              <div className={styles.slideTitle} title={slide.title || fallbackTitle}>
                {slide.title || fallbackTitle}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
