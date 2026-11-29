// GitHub#777: 「移到…」 — a card goes to another column of the board without dragging it. Reached by a long
// press on the card (a finger cannot drag on a phone) and from the card's right-click menu (the same entry
// with a mouse), in the wide and the narrow layout alike. Picking a column does exactly what dropping the
// card there does (`dropPlan`, src/data/board.ts): the board decides, this sheet only lists the columns.
// In the narrow layout it rises from the bottom (styles.css); in the wide one it is a small dialog.
//
// Opened by a long press, the sheet appears under a finger that is still down. Lifting it makes the browser
// send a click to whatever is under the finger now — the backdrop (which would close the sheet) or a row
// (which would move the card to a column nobody picked). So the sheet takes no pointer click until a press
// has started on it (`armed`); a click from the keyboard (Enter / Space on a focused row, `detail` 0) always counts.

import { useEffect, useRef } from 'react';
import { useLayer, useShortcuts } from './keyboard';
import { KEEPS_PANEL } from './outsideClick';
import { Verbatim } from './Verbatim';
import { t, tKey } from '../shared/i18n';

export interface MoveChoice {
  key: string;
  title: string;
  /** a column of the client's own (its title is the client's words), not one of GitHub's */
  own: boolean;
  count: number;
}

export function MoveSheet({ item, columns, from, onPick, onClose }: { item: string; columns: MoveChoice[]; from: string; onPick: (key: string) => void; onClose: () => void }) {
  useLayer('dialog');
  useShortcuts({ cancel: onClose });
  const box = useRef<HTMLDivElement>(null);
  const armed = useRef(false);
  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
  }, []);
  return (
    <div
      className="sheet-backdrop"
      data-testid="move-sheet-backdrop"
      onPointerDownCapture={() => (armed.current = true)}
      onClickCapture={(e) => {
        // the click that ends the press which opened the sheet: nothing is picked, nothing closes
        if (!armed.current && e.detail !== 0) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onClick={onClose}
      {...{ [KEEPS_PANEL]: '' }}
    >
      <div ref={box} className="sheet" role="dialog" aria-label={t('移到…')} data-testid="move-sheet" data-key={item} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title">{t('移到…')}</div>
        {columns.map((c) => (
          <button key={c.key} type="button" className="sheet-row" data-testid="move-to" data-key={c.key} data-title={c.title} disabled={c.key === from} onClick={() => onPick(c.key)}>
            <span>{c.own ? tKey(c.title) : <Verbatim from="github">{c.title}</Verbatim>}</span>
            <span className="count">{c.key === from ? t('当前') : c.count}</span>
          </button>
        ))}
        <button type="button" className="sheet-row sheet-cancel" data-testid="move-cancel" onClick={onClose}>
          {t('取消')}
        </button>
      </div>
    </div>
  );
}
