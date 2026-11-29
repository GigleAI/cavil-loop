// GitHub#777: the narrow layout's bottom bar — 收件箱 / 看板 / 表格 / 设置. It takes the place of the
// wide layout's 看板 / 表格 / 依赖图 switch (still in the view bar, behind 「⋯」) and the top row's ⚙.
// Every entry is the wide layout's own state: 收件箱 is the table's 收件箱 slice (GitHub#752), 看板 and 表格
// are the layouts, 设置 the settings page — so a window made wide again shows exactly what was picked.

import type { ViewSettings } from '../shared/types';
import type { ViewPatch } from '../shared/viewSettings';
import type { NarrowPlace } from '../shared/layout';
import { SLICE_INBOX } from '../data/inbox';
import { Icon, type IconName } from './Icons';
import { t } from '../shared/i18n';

/** which entry is lit: the settings page, else what the view shows (the dependency graph counts as 看板) */
export function narrowPlace(view: Pick<ViewSettings, 'layout' | 'table'>, onSettings: boolean): NarrowPlace {
  if (onSettings) return 'settings';
  if (view.layout === 'table') return view.table.slice === SLICE_INBOX ? 'inbox' : 'table';
  return 'board';
}

/** the view change an entry makes (null: none — 设置 is a page, not a view) */
export function narrowView(to: NarrowPlace, view: Pick<ViewSettings, 'table'>): ViewPatch | null {
  if (to === 'inbox') return { layout: 'table', table: { slice: SLICE_INBOX } };
  if (to === 'table') return { layout: 'table', table: { slice: view.table.slice === SLICE_INBOX ? null : view.table.slice } };
  if (to === 'board') return { layout: 'board' };
  return null;
}

export function narrowTitle(place: NarrowPlace, layout: ViewSettings['layout']): string {
  if (place === 'inbox') return t('收件箱');
  if (place === 'table') return t('表格');
  if (place === 'settings') return t('设置');
  return layout === 'graph' ? t('依赖图') : t('看板');
}

const ENTRIES: { place: NarrowPlace; icon: IconName }[] = [
  { place: 'inbox', icon: 'inbox' },
  { place: 'board', icon: 'board' },
  { place: 'table', icon: 'table' },
  { place: 'settings', icon: 'gear' },
];

export function NarrowNav({ place, inboxCount, onPick }: { place: NarrowPlace; /** 收件箱's 待我处理 number (null: not known yet) */ inboxCount: number | null; onPick: (to: NarrowPlace) => void }) {
  return (
    <nav className="narrow-nav" data-testid="narrow-nav" aria-label={t('页面')}>
      {ENTRIES.map((e) => (
        <button key={e.place} type="button" className={place === e.place ? 'on' : ''} data-testid={`narrow-nav-${e.place}`} aria-current={place === e.place ? 'page' : undefined} onClick={() => onPick(e.place)}>
          <Icon name={e.icon} size={20} />
          <span className="narrow-nav-name">
            {narrowTitle(e.place, 'board')}
            {e.place === 'inbox' && inboxCount !== null && inboxCount > 0 && (
              <span className="narrow-nav-count" data-testid="narrow-nav-inbox-count">
                {inboxCount}
              </span>
            )}
          </span>
        </button>
      ))}
    </nav>
  );
}
