import { badgeText, stateTone } from '../shared/stateTone';
import { UpdateInstalledBar, UpdateReadyBar } from './UpdateViews';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { AppState, BoardData, ColumnMode, CreateJob, Item, Layout } from '../shared/types';
import { waitCard, type WaitCard } from '../data/waitCard';
import type { RepoOptions, WriteAction } from '../shared/actions';
import { sourceLabel } from '../shared/sources';
import { retryByHand, ago, headerStatus, hoverLines, offlineDataText, retryText } from './syncTimes';
import { buildBoard, columnSubText, dropPlan, isOwnColumn, NO_FLOW_DRAG, writesEnabled, type Card, type Column, type ColumnSub, type DropPlan, type FlowSetup } from '../data/board';
import { api } from './api';
import { labelStyle, useDarkMode } from './colors';
import { Icon, itemIcon } from './Icons';
import { ConfirmDialog } from './ConfirmDialog';
import { OPENS_ITEM } from './outsideClick';
import { noteOf, ResultBanner, type ResultNote } from './DetailPanel';
import { noteEditOf, stepNoteEdits, type NoteEdit } from './noteEdits';
import { NewIssueDialog, type GroupSeed } from './NewIssueDialog';
import { applyFilter, mineActive, mineOnly, openOnly, parseFilter, statesStated, type ParsedFilter } from '../shared/filter';
import { MineFilterButton, mineLabel } from './MineFilterButton';
import { isFiltering, syncTrouble, type SyncTrouble, type WarnKind } from './warnings';
import { useLayer, useShortcuts } from './keyboard';
import { EmptyGuide, type SettingsIntent } from './EmptyGuide';
import { FailureNote } from './FailureNote';
import { REREAD_OK_TEXT, rereadResultText, rereadRunningText, useReread, useSecondTick, type Reread } from './reread';
import { emptyGuideOf } from '../shared/emptyGuide';
import { describeFailure, failureOf, hhmm } from '../shared/readFailure';
import { CARRIED_TITLE, TableView } from './TableView';
import { pinnedLabels } from '../shared/pickOrder';
import { blockedLabelsFor, handBackFor } from '../shared/repoLabels';
import { MODES } from '../shared/viewSettings';
import { doneList, inboxList, inboxNotes, inboxParts, specialSlice } from '../data/inbox';
import { DEFAULT_PENDING_LABEL } from '../data/pending';
import type { TableLists } from './TableView';
import { buildTable, repoSources } from '../data/table';
import { GraphView, type GraphSourceInfo } from './GraphView';
import { buildGraph } from '../data/graph';
import { localToday } from './iterationOptions';
import { ViewSettingsPanel } from './ViewSettingsPanel';
import { Avatar } from './Avatar';
import type { BoardRequest } from './App';
import { keyText, type ShortcutId } from './shortcuts';
import { useRepoDrag } from './repoDrag';
import { RepoWebLink } from './RepoWebLink';
import { litTally, parkedKeys, parkedNames, parkedStated, showClosedDefault, showClosedKey, tallyClick, tallyForget, tallyName, searchList, viewBarTallies, type TallyEntry } from '../data/flowTally';
import { parkedScope } from '../shared/tallies';
import { TallyBar, tallyCountText } from './TallyBar';
import { getLang, t, tKey } from '../shared/i18n';
import { SaidText, SourceName, Verbatim, verbatimParts } from './Verbatim';
import { ItemRef } from './ItemRef';
import { tNode } from './tNode';
import { isShown, revealBeside } from './reveal';
import { useNarrow } from './narrow';
import { MoveSheet } from './MoveSheet';

function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** GitHub#372: each layout button's shortcut (the same action, see App) */
const LAYOUT_KEY: Record<Layout, ShortcutId> = { board: 'viewBoard', table: 'viewTable', graph: 'viewGraph' };
const modeLabel = (m: ColumnMode): string => ({ flow: t('流程'), iteration: t('迭代'), status: t('状态'), milestone: t('里程碑') })[m];
const layoutLabel = (l: Layout): string => ({ board: t('看板'), table: t('表格'), graph: t('依赖图') })[l];

interface CardOps {
  canWrite: boolean;
  /** a card can be dragged / moved to another column: writes possible, and not 「流程」 (GitHub#887) */
  canMove: boolean;
  open: (key: string) => void;
  act: (action: WriteAction, okText: string) => Promise<void>;
  /** repository labels, loaded on demand */
  labelsOf: (repo: string) => Promise<RepoOptions>;
  dragStart: (card: Card, from: string) => void;
  /** GitHub#777: 「移到…」 for this card (a long press with a finger) */
  moveStart: (card: Card, from: string) => void;
  /** the "本列来自 …" line: only when two or more Projects are picked (only then can it be either) */
  showProjects: boolean;
  dark: boolean;
  /** GitHub#522: the item the floating detail shows: its card is marked */
  openKey: string | null;
  /** GitHub#904: what an item on the waiting label waits for (null = not on it), and its "等人处理" label's name */
  waitOf: (it: Item) => { wait: WaitCard | null; human: string };
}

/** GitHub#904: a time on this machine's clock, `2026-12-23 09:00` */
const localTime = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function WaitNote({ wait, human }: { wait: WaitCard; human: string }) {
  const list = wait.total > wait.refs.length ? t('{list} 等 {n} 个', { list: wait.refs.join(t('、')), n: wait.total }) : wait.refs.join(t('、'));
  const time = wait.notBefore === null ? '' : localTime(wait.notBefore);
  return (
    <div className="wait-note" data-testid="card-wait">
      {wait.notice && (
        <div className={`wait-notice ${wait.notice}`} data-testid="card-wait-notice" data-verdict={wait.notice}>
          {wait.notice === 'notice'
            ? tNode('有事要看，看完去掉「{label}」；等到后会自动继续', { label: <Verbatim from="user">{human}</Verbatim> })
            : wait.notice === 'stop'
              ? t('已叫停，等到后也不会自动继续')
              : tNode('有「{label}」，没能确认会不会自动继续', { label: <Verbatim from="user">{human}</Verbatim> })}
        </div>
      )}
      <div data-testid="card-wait-for">{list && time ? t('在等 {list}，且不早于 {time}', { list, time }) : list ? t('在等 {list}', { list }) : time ? t('在等到 {time}', { time }) : t('在等前置')}</div>
    </div>
  );
}

/** GitHub#777: how long a finger rests on a card before 「移到…」 opens, and how far it may wander meanwhile (CSS px) */
const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 10;

/** GitHub#777: the board's 「移到…」 as the window's right-click menu reaches it (only while the board shows and can be changed) */
export interface BoardMove {
  can: (key: string) => boolean;
  start: (key: string) => void;
}

function CardView({ card, mode, col, ops }: { card: Card; mode: ColumnMode; col: string; ops: CardOps }) {
  const it = card.item;
  // GitHub's state colour and the badge's state text (draft / close reason included)
  const tone = stateTone(it.kind, it.state, it.stateReason, it.isDraft ?? null);
  const iterations = it.projects.filter((m) => m.iteration).map((m) => m.iteration!.title);
  const [adding, setAdding] = useState<RepoOptions | null>(null);
  // GitHub#800: on a phone a card's labels are only shown — their × / ＋ need a 44-point box each, which made
  // every label 32 tall; labels are changed in the detail (its fields), as in the table's cards
  const narrow = useNarrow();
  const labelEdit = ops.canWrite && !narrow;
  // GitHub#777: a finger held still on the card opens 「移到…」 (a finger cannot drag); the click that ends that press opens nothing
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  const movable = ops.canMove && !card.carried;
  const pressEnd = () => {
    const p = press.current;
    if (p && !p.fired) {
      window.clearTimeout(p.timer);
      press.current = null;
    }
  };
  /** the click after a long press: taken, nothing opens */
  const pressTaken = (e: { preventDefault(): void; stopPropagation(): void }) => {
    if (!press.current?.fired) return false;
    press.current = null;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  const { wait, human: humanLabel } = ops.waitOf(it);
  return (
    <div
      className={`card${card.under ? ' nested' : ''}${card.carried ? ' carried' : ''}${ops.openKey === it.key ? ' open-item' : ''}`}
      data-testid="card"
      data-key={it.key}
      data-open-item={ops.openKey === it.key ? 'yes' : undefined}
      {...{ [OPENS_ITEM]: '' }}
      data-under={card.under ?? undefined}
      data-carried={card.carried ? '' : undefined}
      // GitHub#622: an issue shown only because a matched PR goes under it — it did not match, so it does not drag
      title={card.carried ? tKey(CARRIED_TITLE) : ops.canWrite && !ops.canMove ? tKey(NO_FLOW_DRAG) : undefined}
      draggable={ops.canMove && !card.carried}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', it.key);
        e.dataTransfer.effectAllowed = 'move';
        ops.dragStart(card, col);
      }}
      onClick={(e) => {
        if (!pressTaken(e)) ops.open(it.key);
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== 'touch' || !movable) return;
        const p = { timer: 0, x: e.clientX, y: e.clientY, fired: false };
        p.timer = window.setTimeout(() => {
          p.fired = true;
          ops.moveStart(card, col);
        }, LONG_PRESS_MS);
        press.current = p;
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (p && !p.fired && Math.hypot(e.clientX - p.x, e.clientY - p.y) > LONG_PRESS_SLOP) pressEnd();
      }}
      onPointerUp={pressEnd}
      onPointerCancel={pressEnd}
      onContextMenu={(e) => {
        // a long press that opened 「移到…」 is not also a right click (the window's open menu)
        if (press.current?.fired) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <div className="card-head">
        <span className={`kind ${it.kind} ${tone}`} data-testid="card-state" data-tone={tone}>
          {card.under && (
            <span className="nest-mark" title={t('关联到上面这个 issue 的 PR')}>
              ↳{' '}
            </span>
          )}
          <Icon name={itemIcon(it.kind, it.state, it.stateReason)} size={14} />
          {it.kind === 'pr' ? 'PR' : 'Issue'} · {badgeText(it.kind, it.state, it.stateReason, it.isDraft ?? null)}
        </span>
        <ItemRef className="ref card-repo" repo={it.repo} number={it.number} />
        <span className="spacer" />
        {it.edits?.some((m) => m.status === 'failed' || m.status === 'unconfirmed') && (
          <span className="edit-flag" data-testid="card-edit-flag" title={t('有修改没保存上或没确认，打开看详情')}>
            <Icon name="warn" size={12} /> {t('修改未保存')}
          </span>
        )}
        <span className="card-author" data-testid="card-author" title={it.author ? t('作者 {who}', { who: it.author }) : t('作者 {who}', { who: t('（已删除的账号）') })} {...verbatimParts('github', [it.author])}>
          <Avatar login={it.author} size={20} bot={it.authorBot} />
        </span>
      </div>
      <a
        className="card-title"
        href={it.url}
        data-testid="card-title"
        onClick={(e) => {
          e.preventDefault();
          if (!pressTaken(e)) ops.open(it.key);
        }}
      >
        <Verbatim from="github">{it.title}</Verbatim>
      </a>
      <div className="labels" onClick={(e) => e.stopPropagation()}>
        {it.labels.map((l) => (
          <span key={l.name} className={`label${it.edits?.some((m) => m.label === l.name && ['saving', 'verifying', 'observing'].includes(m.status)) ? ' pending' : ''}`} style={labelStyle(l.color, ops.dark)}>
            <Verbatim from="github">{l.name}</Verbatim>
            {labelEdit && (
              <button
                className="label-x"
                data-testid="card-label-remove"
                data-label={l.name}
                title={t('去掉「{label}」', { label: l.name })}
                {...verbatimParts('github', [l.name])}
                onClick={() => void ops.act({ kind: 'removeLabel', key: it.key, label: l.name }, t('{repo}#{number}：{what}', { repo: it.repo, number: it.number, what: t('已去掉标签「{label}」', { label: l.name }) }))}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {labelEdit &&
          (adding ? (
            <select
              data-testid="card-label-add-select"
              autoFocus
              value=""
              onBlur={() => setAdding(null)}
              onChange={(e) => {
                const v = e.target.value;
                setAdding(null);
                if (v) void ops.act({ kind: 'addLabel', key: it.key, label: v }, t('{repo}#{number}：{what}', { repo: it.repo, number: it.number, what: t('已加上标签「{label}」', { label: v }) }));
              }}
            >
              <option value="">{adding.error ?? t('选一个标签')}</option>
              {adding.labels
                .filter((l) => !it.labels.some((x) => x.name === l.name))
                .map((l) => (
                  <option key={l.name} value={l.name} data-verbatim="github">
                    {l.name}
                  </option>
                ))}
            </select>
          ) : (
            <button className="label-plus" data-testid="card-label-add" title={t('加标签')} onClick={async () => setAdding(await ops.labelsOf(it.repo))}>
              +
            </button>
          ))}
      </div>
      {wait && <WaitNote wait={wait} human={humanLabel} />}
      {card.carried && (
        <div className="carried-note" data-testid="carried-note">
          {t('随 PR 显示 · 不在筛选结果里')}
        </div>
      )}
      <div className="meta">
        {iterations.length > 0 && (
          <span title={t('迭代')}>
            <Icon name="iteration" size={14} />
            <Verbatim from="github">{[...new Set(iterations)].join(t('、'))}</Verbatim>
          </span>
        )}
        {it.milestone && (
          <span title={t('里程碑')}>
            <Icon name="milestone" size={14} />
            <Verbatim from="github">{it.milestone.title}</Verbatim>
          </span>
        )}
        {it.assignees.length > 0 && (
          <span className="people" data-testid="card-assignees" title={t('负责人 {who}', { who: it.assignees.join(t('、')) })} {...verbatimParts('github', it.assignees)}>
            {it.assignees.map((a) => (
              <span key={a} className="person">
                <Avatar login={a} size={18} />
                <Verbatim from="github">{a}</Verbatim>
              </span>
            ))}
          </span>
        )}
        {ops.showProjects && it.projects.length > 0 && (
          <span data-testid="card-projects">
            {mode !== 'milestone' && card.projectTitles.length
              ? tNode('本列来自 {boards}', { boards: <Verbatim from="github">{card.projectTitles.join(t('、'))}</Verbatim> })
              : tNode('在 {boards}', { boards: <Verbatim from="github">{it.projects.map((p) => p.projectTitle).join(t('、'))}</Verbatim> })}
          </span>
        )}
      </div>
    </div>
  );
}

/** GitHub#297: below this a swimlane's columns stop shrinking (one card's head still shows) */
export const LANE_COL_MIN = 48;

/**
 * GitHub#297: the tallest a column in a swimlane may be on this board: half the board's visible height,
 * and no more than what is left once this lane's head, its row's padding and scrollbar, the gap and
 * the next lane's head are taken out — all measured from the page, not assumed.
 */
function laneColumnMax(board: HTMLElement): number {
  const cs = getComputedStyle(board);
  const h = board.clientHeight - parseFloat(cs.paddingTop || '0') - parseFloat(cs.paddingBottom || '0');
  const head = board.querySelector<HTMLElement>('.lane-head');
  const headH = head ? head.offsetHeight + parseFloat(getComputedStyle(head).marginBottom || '0') : 36;
  const lane = board.querySelector<HTMLElement>('.lane');
  const gap = lane ? parseFloat(getComputedStyle(lane).marginBottom || '0') : 16;
  let row = 6;
  for (const r of board.querySelectorAll<HTMLElement>('.lane > .columns'))
    row = Math.max(row, parseFloat(getComputedStyle(r).paddingBottom || '0') + (r.offsetHeight - r.clientHeight));
  const room = Math.floor(h - 2 * headH - row - gap - 2);
  return Math.max(LANE_COL_MIN, Math.min(Math.floor(h / 2), room));
}

function ColumnView({ col, cards, mode, ops, onDrop }: { col: Column; cards: Card[]; mode: ColumnMode; ops: CardOps; onDrop: (col: Column) => void }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={`column${over ? ' drop-over' : ''}`}
      data-testid="column"
      data-key={col.key}
      data-title={col.title}
      onDragOver={(e) => {
        if (!ops.canMove) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onDrop(col);
      }}
    >
      <div className="column-head">
        <b>{isOwnColumn(col.key) ? tKey(col.title) : <Verbatim from="github">{col.title}</Verbatim>}</b> <span className="count" data-testid="column-count">{cards.length}</span>
        {col.sub && (
          <div className="small muted sub">
            <ColumnSubLine sub={col.sub} />
          </div>
        )}
      </div>
      <div className="column-body">
        {cards.map((c) => (
          <CardView key={c.id} card={c} mode={mode} col={col.key} ops={ops} />
        ))}
        {cards.length === 0 && <div className="empty-note">{ops.canMove ? t('没有条目 · 可把卡片拖到这里') : t('没有条目')}</div>}
      </div>
    </div>
  );
}

/** the line under a column's title; the Project titles shown as is */
function ColumnSubLine({ sub }: { sub: ColumnSub }) {
  if (sub.kind === 'due') return <>{t('截止 {date}', { date: sub.date })}</>;
  if (sub.kind === 'noDue') return <>{t('无截止日期')}</>;
  if (sub.kind === 'flow') return <>{columnSubText(sub)}</>;
  if (!sub.projects.length) return <>{t('{date} 起', { date: sub.date })}</>;
  return <>{tNode('{date} 起 · {projects}', { date: sub.date, projects: <Verbatim from="github">{sub.projects.join(t('、'))}</Verbatim> })}</>;
}

/** The yellow bars' "×" (GitHub#153): the window decides what is shown, the board only asks. */
export interface BoardWarnings {
  shown: (kind: WarnKind) => boolean;
  close: (kind: WarnKind) => void;
}

/** A yellow bar with a "×" that closes only this bar. */
function WarnBar({ kind, warn, children }: { kind: WarnKind; warn: BoardWarnings; children: ReactNode }) {
  if (!warn.shown(kind)) return null;
  return (
    <div className="banner warn closable" data-testid={kind}>
      <Icon name="warn" />
      <span className="banner-text">{children}</span>
      <button className="banner-close" aria-label={t('关闭提示')} title={t('关闭提示')} data-testid={`${kind}-close`} onClick={() => warn.close(kind)}>
        <Icon name="x" />
      </button>
    </div>
  );
}

/**
 * GitHub#248: sources that failed this round, as a ⚠️ next to the refresh button instead of two
 * full-width bars. A click opens the details (what the bars used to say); a second click, a click
 * outside or Esc puts them away. Mounted only while there is trouble, so a later failure never
 * opens it by itself.
 */
/** GitHub#455: how long "已重新读取，所有来源都读到了" stays next to refresh */
const REREAD_OK_MS = 5000;

function SyncTroubleButton({ trouble, describe, retryOf, appKind, sync, reread }: { trouble: SyncTrouble; describe: (f: SyncTrouble['failed'][number]) => ReactNode; retryOf: (f: SyncTrouble['failed'][number]) => string | null; appKind: AppState['signedInAppKind']; sync: AppState['sync']; reread: Reread }) {
  const [open, setOpen] = useState(false);
  // GitHub#455: the outcome line stays until the next click or until the panel is put away
  const close = () => {
    setOpen(false);
    reread.clear();
  };
  const box = useRef<HTMLSpanElement>(null);
  const n = trouble.failed.length;
  // GitHub#558: refused by GitHub's rate limit (and nothing else) — yellow, with when GitHub lets reading start again
  const limitText = trouble.limited ? (trouble.limitedUntil !== null ? t('GitHub 限流（{time} 恢复）', { time: hhmm(trouble.limitedUntil) }) : t('GitHub 限流')) : null;
  const label = limitText
    ? t('{text}：GitHub 暂时拒绝了这个账号的读取，到时自动再读（点开看详情）', { text: limitText })
    : trouble.incomplete
      ? t('同步不完整：{n} 个来源读取失败（点开看详情）', { n })
      : t('有来源这次没读全，筛选结果可能不全（点开看详情）');
  return (
    <span className="trouble-anchor" ref={box}>
      <button
        className={`icon-btn trouble-btn${limitText ? ' rate-limited' : ''}${open ? ' on' : ''}`}
        data-testid="sync-trouble"
        data-limited={limitText ? 'yes' : 'no'}
        data-open={open ? 'yes' : 'no'}
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Icon name="warn" />
        {limitText && <span className="rate-limited-text">{limitText}</span>}
      </button>
      {open && <SyncTroublePanel trouble={trouble} describe={describe} retryOf={retryOf} appKind={appKind} sync={sync} box={box} reread={reread} onClose={close} />}
    </span>
  );
}

function SyncTroublePanel({
  trouble,
  describe,
  retryOf,
  appKind,
  sync,
  box,
  reread,
  onClose,
}: {
  trouble: SyncTrouble;
  describe: (f: SyncTrouble['failed'][number]) => ReactNode;
  retryOf: (f: SyncTrouble['failed'][number]) => string | null;
  appKind: AppState['signedInAppKind'];
  /** GitHub#755: where the refresh by hand is (the running line) */
  sync: AppState['sync'];
  box: RefObject<HTMLSpanElement | null>;
  /** GitHub#455: the one reread both buttons start; the panel shows it running and what it came to */
  reread: Reread;
  onClose: () => void;
}) {
  const rs = reread.state;
  const running = rs.phase === 'running';
  const now = useSecondTick(running);
  const result = rs.phase === 'done' ? rereadResultText(rs) : null;
  // on top while open: Esc is ours (the same layer the label picker uses)
  useLayer('picker');
  useShortcuts({ pickerClose: onClose });
  useEffect(() => {
    const out = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, [box, onClose]);
  return (
    <div className="trouble-panel" data-testid="sync-trouble-panel" role="dialog" aria-label={trouble.limited ? t('GitHub 限流中') : t('同步不完整')}>
      {trouble.incomplete && (
        <>
          <div className="trouble-head">
            <Icon name="warn" />
            {trouble.limited ? t('GitHub 限流中') : t('同步不完整')}
          </div>
          <ul data-testid="sync-trouble-incomplete">
            {trouble.failed.map((f) => (
              <li key={f.sourceKey} data-testid="sync-trouble-source" data-key={f.sourceKey}>
                {describe(f)}
                {retryOf(f) && (
                  <small className="trouble-retry" data-testid="sync-trouble-retry">
                    {retryOf(f)}
                  </small>
                )}
                {/* GitHub#401: the same explanation, buttons and GitHub's words as Settings and the empty board */}
                <FailureNote failure={failureOf(f)} state={{ signedInAppKind: appKind }} reread={reread} testid="sync-trouble-failure" />
              </li>
            ))}
          </ul>
          {trouble.failed.some((f) => retryOf(f) !== null) && (
            <div className="trouble-note" data-testid="sync-trouble-by-hand">
              {retryByHand()}
            </div>
          )}
        </>
      )}
      {trouble.filterIncomplete && (
        <div className="trouble-filter" data-testid="sync-trouble-filter">
          {t('有来源这次没读全，筛选结果可能不全。')}
        </div>
      )}
      {running && (
        <div className="reread-line running" data-testid="sync-trouble-running" role="status">
          <span className="spin" aria-hidden="true" />
          <span>{rereadRunningText(rs.startedAt, now, sync)}</span>
        </div>
      )}
      {result && (
        <div className="reread-line bad" data-testid="sync-trouble-result" data-kind={rs.phase === 'done' ? rs.outcome.kind : undefined} role="status">
          <Icon name="warn" />
          <span>{result}</span>
        </div>
      )}
      <div className="trouble-foot">
        <button className={running ? 'reread-busy' : undefined} data-testid="sync-trouble-resync" data-running={running ? 'yes' : 'no'} onClick={reread.run}>
          {running ? <span className="spin" aria-hidden="true" /> : <Icon name="refresh" />}
          {running ? t('正在重新同步…') : t('重新同步')}
        </button>
      </div>
    </div>
  );
}

/** GitHub#250: opened from a notice above the board to do this with one of the item's operations */
export type OpenIntent = { opId: string; what: 'retry' };

export function BoardView({
  state,
  data,
  query,
  setQuery,
  parsed,
  warn,
  onOpen,
  detailKey,
  floatKey = null,
  floatOpening = null,
  floatPanel = null,
  leftNote = null,
  request = null,
  onRequestTaken,
  onSettings,
  onKeysHelp,
  tallySaved,
  tools = null,
  onFront,
  tallyPick: pickProp,
  onTallyPick,
  onInboxCount,
  moveRef,
}: {
  state: AppState;
  data: BoardData;
  query: string;
  setQuery: (q: string) => void;
  parsed: ParsedFilter;
  warn: BoardWarnings;
  /**
   * Open this item (`intent`: to do this with one of its operations, GitHub#250). GitHub#442: in the
   * floating panel by default, in a tab with ⌘ / Ctrl held — the window decides (App).
   */
  onOpen: (key: string, intent?: OpenIntent) => void;
  /**
   * GitHub#397: the item whose detail tab is in front; null = the home tab is. Behind a detail tab the
   * board stays mounted, but its keys are not its own.
   */
  detailKey: string | null;
  /** GitHub#442: the item the floating detail shows over the board, and the panel itself */
  floatKey?: string | null;
  /** GitHub#522: which opening of the floating panel this is (changes with every opening): the board scrolls to its item once per opening */
  floatOpening?: number | null;
  floatPanel?: ReactNode;
  /** a change made in a detail tab that has since been left: its result is said here (`seq` changes with every one) */
  leftNote?: { note: ResultNote; about?: WriteAction; seq: number } | null;
  /** a shortcut that needs the board (GitHub#192): done once, then handed back */
  request?: BoardRequest | null;
  onRequestTaken?: () => void;
  onSettings: (intent?: SettingsIntent) => void;
  onKeysHelp?: () => void;
  /** GitHub#404: the search text from before a flow number was clicked; kept by the window so the settings page does not lose it */
  tallySaved?: { current: string | null };
  /**
   * GitHub#467: the window's top row, where the board draws its tools (search, sync state, refresh, new
   * issue, settings, the account) — they stay there while a detail tab is in front. null: not drawn yet.
   */
  tools?: HTMLElement | null;
  /**
   * GitHub#467: bring the board to the front (a tool used while a detail tab is in front). `keepFocus`:
   * the search box is being typed in — it stays focused (and open) for the next key.
   */
  onFront?: (keepFocus?: boolean) => void;
  /** GitHub#464: the number last clicked (kept by the window) — tells numbers with the same click text apart */
  tallyPick?: string | null;
  onTallyPick?: (kind: string | null) => void;
  /** GitHub#777: 收件箱's 待我处理 number, for the narrow layout's bottom bar (told whenever it changes) */
  onInboxCount?: (n: number) => void;
  /** GitHub#777: where the board puts its 「移到…」 for the window's right-click menu */
  moveRef?: MutableRefObject<BoardMove | null>;
}) {
  const now = useNow();
  const narrow = useNarrow();
  // GitHub#777: the narrow layout's 「⋯」 — the view bar folds away behind it
  const [barOpen, setBarOpen] = useState(false);
  const [showEnded, setShowEnded] = useState(false);
  const [panel, setPanel] = useState(false);
  const { view, sync } = state;
  const today = localToday(now);
  // GitHub#496: the table's label picker keeps these near the top, like the detail panel's
  // GitHub#513: built from the whole setting, like the detail panel and new issue (pending/later included);
  // the list is kept while the names stay the same
  // GitHub#569: each item's repository's own names
  const repoLabels = state.repoLabels;
  const sharedHand = state.handBack;
  const pinned = useMemo(() => (repo: string) => pinnedLabels(handBackFor({ handBack: sharedHand, repoLabels }, repo)), [sharedHand, repoLabels]);
  // GitHub#404: the flow numbers, over every item of the ticked sources (not the search result)
  // GitHub#468: the numbers are the table set in Settings; a condition of one's own is judged with the board's context
  // GitHub#514: the same function feeds Settings' live preview
  const tallyDefs = state.tallies;
  const handBack = state.handBack;
  // GitHub#689: 「只看我的」 narrows the items first — the numbers and every layout's list start from these.
  // Items brought along faded (an issue with its matched PR, sub-issues, the graph's context) still come from
  // all of `data.items`, as for a search.
  const mineOn = mineActive(state.mineFilter, state.viewer);
  const mineOthers = state.mineFilter.authors.length + state.mineFilter.assignees.length > 0;
  const pool = useMemo(() => mineOnly(data.items, state.mineFilter, state.viewer), [data.items, state.mineFilter, state.viewer]);
  const tally = useMemo(
    () =>
      viewBarTallies(
        pool,
        tallyDefs,
        handBack,
        { viewer: state.viewer, today, projects: data.projects },
        (repo) => handBackFor({ handBack, repoLabels }, repo),
        Object.keys(repoLabels),
        // GitHub#643: which repositories the ticked sources can hold — decides whether a written "稍后处理" row folds
        parkedScope(state.sources, view.selected),
      ),
    [pool, data.projects, tallyDefs, handBack, repoLabels, state.viewer, today, state.sources, view.selected],
  );
  // a window without its own memory (tests mounting the board alone) keeps the pick here
  const [ownPick, setOwnPick] = useState<string | null>(null);
  const pick = onTallyPick ? (pickProp ?? null) : ownPick;
  const setPick = onTallyPick ?? setOwnPick;
  const lit = litTally(query, tally, pick);
  const litEntry = tally.find((e) => e.kind === lit) ?? null;
  // GitHub#464: the "显示已关闭" switch in effect (the lit number's, else the layout's); a search that
  // says open / closed / merged itself decides instead, and the switch is greyed out
  const closedKey = showClosedKey(view.layout, lit, view.mode === 'flow');
  const statesInSearch = statesStated(parsed);
  // a number not switched yet starts as it counts (on for "等人处理", GitHub#462); a layout is always stored
  const closedOn = view.showClosed[closedKey] ?? showClosedDefault(litEntry, closedKey);
  const hideClosed = !statesInSearch && !closedOn;
  // GitHub#622: while the search box holds a condition (a lit number included), a matched PR whose issue did not
  // match brings that issue along, faded (board and table, with PRs under issues on — the builders check that)
  // GitHub#689: 「只看我的」 is a condition too — what it brings along is faded the same way
  const carrying = isFiltering(parsed) || mineOn;
  // GitHub#708 / #741: while 「显示稍后处理」 is off, items carrying their repository's parked label are left out —
  // from the list, and from the data the board and table bring related items in from (sub-issues under a parent, an
  // issue under its PR), so nothing brings them back. The graph keeps every item as the other end of a relation: a
  // parked blocker still shows, faded, and still counts in "被 N 项挡住". A search that names the parked label itself
  // (the lit 「稍后处理」 number included) decides instead, and the switch is greyed out. The parked label left empty
  // hides nothing, and the switch is not shown.
  const parkedOff = handBack.later.trim() === '';
  // GitHub#741: the board layout's bar (its widest: 分列 and 泳道 too) keeps one line at the window size the app opens
  // with only when 「视图设置」 and 「快捷键」 show just their icon / key there (the words stay for screen readers and
  // in the tooltip) and its gaps are a little tighter (styles.css `.vbar.compact`). The table and the graph have the
  // room and keep the words.
  const compactBar = view.layout === 'board';
  // the names the ticked sources' repositories use (never a repository not ticked, or removed with its settings kept)
  const namesInUse = useMemo(
    () => parkedNames(data.items, handBack.later, (repo) => handBackFor({ handBack, repoLabels }, repo).later),
    [data.items, handBack, repoLabels],
  );
  const parkedInSearch = parkedStated(parsed, namesInUse, litEntry);
  const hideParked = !view.showParked && !parkedInSearch;
  const parked = useMemo(
    () => (hideParked ? parkedKeys(data.items, handBack.later, (repo) => handBackFor({ handBack, repoLabels }, repo).later) : new Set<string>()),
    [hideParked, data.items, handBack, repoLabels],
  );
  const related = useMemo(() => (parked.size ? data.items.filter((it) => !parked.has(it.key)) : data.items), [parked, data.items]);
  const { items, parkedHidden } = useMemo(() => {
    // GitHub#569: a lit number whose repositories name its label differently narrows the search to each
    // repository's own name (the search box cannot say "this name in that repository")
    const hit = searchList(pool, parsed, { viewer: state.viewer, today, projects: data.projects }, litEntry);
    const listed = hideClosed ? openOnly(hit) : hit;
    const kept = parked.size ? listed.filter((it) => !parked.has(it.key)) : listed;
    return { items: kept, parkedHidden: listed.length - kept.length };
  }, [pool, data.projects, parsed, state.viewer, today, hideClosed, litEntry, parked]);
  // GitHub#887: 「流程」 — each repository's flow label names from the settings (its own, else the shared ones), and which
  // of the two switchable columns stand while empty: only those whose items the switches have not left out of the list
  const blockedLabels = state.blockedLabels;
  const flowSetup = useMemo<FlowSetup | null>(
    () =>
      view.mode !== 'flow'
        ? null
        : {
            names: (repo) => {
              const hb = handBackFor({ handBack, repoLabels }, repo);
              return {
                human: hb.human.trim() || DEFAULT_PENDING_LABEL,
                agent: hb.agent,
                running: hb.running,
                blocked: hb.blocked,
                later: parkedOff ? '' : hb.later,
                flow: blockedLabelsFor({ handBack, repoLabels, blockedLabels }, repo).flow,
              };
            },
            later: !parkedOff && !hideParked,
            done: !hideClosed,
          },
    [view.mode, handBack, repoLabels, blockedLabels, parkedOff, hideParked, hideClosed],
  );
  // the column / group lines are worded when built: built again when the language changes
  const lang = getLang();
  const board = useMemo(
    () => buildBoard(items, data.projects, view.mode, view.swimlanes, today, view.table.sort, view.prsUnderIssues, state.repoOrder, carrying ? related : null, flowSetup),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, data.projects, view.mode, view.swimlanes, today, view.table.sort, view.prsUnderIssues, state.repoOrder, lang, carrying, related, flowSetup],
  );
  // GitHub#368: built once here, so the view bar's counts and the table come from the same result
  // GitHub#587: the repository sources shown on the board keep their place in the table when nothing of theirs is shown
  const tableRepos = useMemo(() => repoSources(state.sources, view.selected, sync.times), [state.sources, view.selected, sync.times]);
  // GitHub#752: the table's 「收件箱」 and 「最近完成」 — from what the search and the parked switch leave of every item
  // (open and closed: 「显示已关闭」 is not theirs), narrowed by the 「只看我的」 panel's conditions whatever its switch
  const special = view.layout === 'table' ? specialSlice(view.table.slice) : null;
  const listBase = useMemo(() => {
    if (view.layout !== 'table') return [];
    const hit = searchList(data.items, parsed, { viewer: state.viewer, today, projects: data.projects }, litEntry);
    return parked.size ? hit.filter((it) => !parked.has(it.key)) : hit;
  }, [view.layout, data.items, parsed, state.viewer, today, data.projects, litEntry, parked]);
  const inbox = useMemo(
    () => inboxList(listBase, state.inboxThreads, state.mineFilter, state.viewer, (repo) => handBackFor({ handBack, repoLabels }, repo).human.trim() || DEFAULT_PENDING_LABEL),
    [listBase, state.inboxThreads, state.mineFilter, state.viewer, handBack, repoLabels],
  );
  const done = useMemo(() => doneList(listBase, state.doneDays, now, state.mineFilter, state.viewer), [listBase, state.doneDays, now, state.mineFilter, state.viewer]);
  // GitHub#768: the number counts only what waits on the human; the notifications get a dot (same list as the groups)
  const inboxSplit = useMemo(() => inboxParts(inbox), [inbox]);
  const notes = inboxNotes({ githubActivity: state.githubActivity, githubApp: state.signedInAppKind === 'github-app', inboxRead: state.inboxRead, problem: state.githubActivityProblem });
  const lists: TableLists = {
    inbox: inboxSplit.pending.length,
    inboxNotified: inboxSplit.notified.length,
    done: done.rows.length,
    unknown: done.unknown,
    days: state.doneDays,
    viewerKnown: Boolean(state.viewer),
    inboxNote: notes.note,
    inboxStale: notes.stale,
  };
  useEffect(() => {
    onInboxCount?.(lists.inbox);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lists.inbox]);
  const table = useMemo(
    () =>
      view.layout === 'table'
        ? buildTable(items, data.projects, view.table, today, view.prsUnderIssues, state.repoOrder, related, tableRepos, carrying, special ? { kind: special, rows: special === 'inbox' ? inbox : done.rows } : null)
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view.layout, items, data.projects, view.table, today, view.prsUnderIssues, state.repoOrder, related, tableRepos, lang, carrying, special, inbox, done],
  );
  const selected = new Set(view.selected ?? state.sources.map((s) => s.key));
  const titles = new Map(data.projects.map((p) => [p.key, p.title]));
  // GitHub#350: the dependency graph of what the sources and search picked
  // GitHub#429: plus the loop's own prerequisite registrations, read under the waiting label setting
  const graph = useMemo(
    () => (view.layout === 'graph' ? buildGraph(data.items, items, (repo: string) => handBackFor({ handBack: sharedHand, repoLabels }, repo).blocked) : null),
    [view.layout, data.items, items, sharedHand, repoLabels],
  );
  const ownSaved = useRef<string | null>(null);
  const saved = tallySaved ?? ownSaved;
  // the box changed some other way and no longer shows a number's query: the remembered search is void.
  // Run as the screen update commits, not some time after it (GitHub#894): a click between the two had its
  // just-remembered search voided by this check of the update before, still seeing the old box.
  useLayoutEffect(() => {
    saved.current = tallyForget(saved.current, query, tally, pick);
    // no number shown any more: the remembered pick is void too (a later text typed by hand starts from the first).
    // Asked with the pick: a number narrowed per repository is lit only through it (GitHub#569)
    if (litTally(query, tally, pick) === null && pick !== null) setPick(null);
  }, [query, tally, saved, pick, setPick]);
  const clickTally = (e: TallyEntry) => {
    const next = tallyClick(query, saved.current, e, tally, pick);
    saved.current = next.saved;
    setPick(next.pick);
    if (next.query !== query) setQuery(next.query);
  };
  const failed = sync.sources.filter((s) => !s.ok);
  const header = headerStatus(sync, now);
  const trouble = syncTrouble(sync, parsed);
  // GitHub#455: a reread started from the ⚠️ panel; kept here so its outcome outlives the panel (all read → ⚠️ and panel go).
  // The green note is not a state of its own: it is shown exactly while the reread's latest outcome is "all read"
  // (and nothing failed since), and its timer puts that outcome back to idle. A new click replaces the outcome, so an
  // old note can never come back (PR #458 review round 1: a separate "shown" value outlived the timer that cleared it).
  const reread = useReread();
  const rereadOk = reread.state.phase === 'done' && reread.state.outcome.kind === 'ok' ? reread.state.at : null;
  useEffect(() => {
    if (rereadOk === null) return;
    const t = setTimeout(() => reread.clear(), REREAD_OK_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rereadOk]);
  // something failed again after it: that "all read" is over for good, not just hidden until the next recovery
  const troubleNow = trouble !== null;
  useEffect(() => {
    if (rereadOk !== null && troubleNow) reread.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rereadOk, troubleNow]);
  const okShown = rereadOk !== null && !troubleNow;
  const labelOf = (sourceKey: string) => {
    const s = state.sources.find((x) => x.key === sourceKey);
    return s ? sourceLabel(s, titles.get(s.key)) : sourceKey;
  };
  // GitHub#401: the same words as Settings and the empty board's card (shared/readFailure.ts)
  /** a source's name for the page: its GitHub parts shown as is */
  const nameOf = (sourceKey: string): ReactNode => {
    const s = state.sources.find((x) => x.key === sourceKey);
    return s ? <SourceName source={s} title={titles.get(s.key)} /> : <Verbatim from="github">{sourceKey}</Verbatim>;
  };
  const describeFailed = (f: (typeof failed)[number]): ReactNode => {
    const why = describeFailure(failureOf(f), now, state.signedInAppKind ?? 'oauth').title;
    // GitHub#808: the pages read before the failure are shown; only the rest is as old as before
    if (f.landed)
      return f.dataFrom
        ? tNode('{source} 读取失败（{why}），只完成了部分刷新：已更新 {n} 条，其余沿用 {ago}的数据', { source: nameOf(f.sourceKey), why, n: f.landed, ago: ago(f.dataFrom, now) })
        : tNode('{source} 读取失败（{why}），只完成了部分刷新：已更新 {n} 条，其余还没有读到', { source: nameOf(f.sourceKey), why, n: f.landed });
    return f.dataFrom
      ? tNode('{source} 读取失败（{why}），显示的是 {ago}的数据', { source: nameOf(f.sourceKey), why, ago: ago(f.dataFrom, now) })
      : tNode('{source} 读取失败（{why}），显示的是空的数据', { source: nameOf(f.sourceKey), why });
  };
  // GitHub#401: the empty board's card (add a source / why nothing was read)
  const guide = emptyGuideOf(
    state.sources,
    view.selected,
    sync.sources,
    data.items.map((it) => it.sources),
  );
  const canWrite = writesEnabled(sync) && state.sources.length > 0;
  // GitHub#397: an item opens in its own detail tab (the window's, see App)
  const openItem = (key: string) => onOpen(key);
  // false = closed; true = the plain dialog; a seed = from a table group's "+" (GitHub#214)
  const [newIssue, setNewIssue] = useState<boolean | GroupSeed | { draft: CreateJob['draft'] }>(false);
  const searchBox = useRef<HTMLInputElement>(null);
  // GitHub#467: the search box is small until it is used (focused), then wide; leaving it keeps what it holds
  const [searchOpen, setSearchOpen] = useState(false);
  // GitHub#323: the bar's note, and the field change a failed one is about (it goes once that change is over)
  const [shownNote, setShownNote] = useState<{ note: ResultNote; watch: NoteEdit[] } | null>(null);
  const note = shownNote?.note ?? null;
  const setNote = (n: ResultNote | null, about?: WriteAction) => {
    const e = n?.kind === 'error' && about ? noteEditOf(about) : null;
    setShownNote(n ? { note: n, watch: e ? [e] : [] } : null);
  };
  useEffect(() => {
    if (leftNote) setNote(leftNote.note, leftNote.about);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftNote?.seq]);
  useEffect(() => {
    if (!shownNote?.watch.length) return;
    const step = stepNoteEdits(shownNote.watch, data.items);
    if (step.over) setShownNote((cur) => (cur === shownNote ? null : cur));
    else if (step.watch !== shownNote.watch) setShownNote((cur) => (cur === shownNote ? { ...cur, watch: step.watch } : cur));
  }, [shownNote, data.items]);
  const [busy, setBusy] = useState(false);
  // a shortcut pressed on any page (GitHub#192): done once here, then dropped by App so coming
  // back to the board later never repeats it. "New issue" only when its button would work.
  useEffect(() => {
    if (!request) return;
    if (request.kind === 'search') {
      // GitHub#467: the box lives in the window's top row; coming back from a page without that row it is
      // drawn a moment after the board — the request waits for it (it is taken once the box is there)
      if (!searchBox.current) return;
      searchBox.current.focus();
      searchBox.current.select();
    } else if (request.draft) setNewIssue({ draft: request.draft });
    else if (canWrite) setNewIssue(true);
    onRequestTaken?.();
  }, [request?.seq, tools]);
  const [confirm, setConfirm] = useState<Extract<DropPlan, { kind: 'confirm' }> | null>(null);
  const [choice, setChoice] = useState(0);
  const dragging = useRef<{ card: Card; from: string } | null>(null);
  // GitHub#304: a swimlane's head drags the repository to another place; a card drag that never landed is forgotten first
  const laneDrag = useRepoDrag(board.lanes ?? [], () => (dragging.current = null));
  const labelCache = useRef(new Map<string, Promise<RepoOptions>>());
  const dark = useDarkMode();
  const pickedProjects = state.sources.filter((s) => s.kind === 'project' && selected.has(s.key)).length;

  /** run actions one after another; stop at the first refusal (the rest are not sent) */
  const runAll = async (actions: WriteAction[], okText: string) => {
    setBusy(true);
    let warn: string[] = [];
    // GitHub#488: field changes the controller recorded are said by the card and the window's notice area
    let allHeld = true;
    for (const a of actions) {
      const r = await api().act(a);
      if (!r.ok) {
        setBusy(false);
        const done = actions.indexOf(a);
        if (!r.held) setNote({ kind: 'error', text: done ? t('前 {n} 项已改好；{error}', { n: done, error: `${r.error}` }) : `${r.error}` }, a);
        return;
      }
      if (!r.held) allHeld = false;
      if (r.warning) warn.push(r.warning);
    }
    setBusy(false);
    if (!allHeld || warn.length) setNote(noteOf({ ok: true, error: null, warning: warn.join(t('；')) || null }, okText));
  };
  // GitHub#887: 「流程」 columns are the loop's flow labels — a card is never dragged or moved between them
  const canMove = canWrite && board.mode !== 'flow';
  const ops: CardOps = {
    // GitHub#229: a change shows on the card at once; the board does not wait for GitHub's answer
    canWrite,
    canMove,
    open: openItem,
    act: (a, okText) => runAll([a], okText),
    labelsOf: (repo) => {
      let p = labelCache.current.get(repo);
      if (!p) {
        p = api().repoOptions(repo);
        labelCache.current.set(repo, p);
        p.then((r) => r.error && labelCache.current.delete(repo));
      }
      return p;
    },
    dragStart: (card, from) => (dragging.current = { card, from }),
    moveStart: (card, from) => {
      if (canMove && !card.carried) setMoving({ card, from });
    },
    showProjects: pickedProjects >= 2,
    dark,
    openKey: floatKey,
    waitOf: (it) => {
      const s = { handBack: sharedHand, repoLabels, blockedLabels };
      const hand = handBackFor(s, it.repo);
      return { wait: waitCard(it, hand, blockedLabelsFor(s, it.repo), Date.now()), human: hand.human };
    },
  };
  // GitHub#777: 「移到…」 — the card and the column it is in; picking a column is a drop there
  const [moving, setMoving] = useState<{ card: Card; from: string } | null>(null);
  const cardAt = (key: string): { card: Card; from: string } | null => {
    for (const c of board.columns) {
      const card = c.cards.find((x) => x.item.key === key && !x.carried);
      if (card) return { card, from: c.key };
    }
    return null;
  };
  if (moveRef)
    moveRef.current =
      view.layout === 'board' && canMove
        ? {
            can: (key) => cardAt(key) !== null,
            start: (key) => {
              const m = cardAt(key);
              if (m) setMoving(m);
            },
          }
        : null;
  // the board leaves (the settings page): the right-click menu no longer offers its 「移到…」
  useEffect(
    () => () => {
      if (moveRef) moveRef.current = null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const moveTo = (key: string) => {
    const m = moving;
    setMoving(null);
    const col = board.columns.find((c) => c.key === key);
    if (m && col && canMove) applyPlan(dropPlan(m.card, m.from, col, board.mode, data.projects));
  };
  const onDrop = (col: Column) => {
    const d = dragging.current;
    dragging.current = null;
    if (!d || !canMove) return;
    applyPlan(dropPlan(d.card, d.from, col, board.mode, data.projects));
  };
  /** what a drop decided, for a card on the board and a row in the table alike (GitHub#294) */
  const applyPlan = (plan: DropPlan) => {
    if (plan.kind === 'refuse') setNote({ kind: 'error', text: t('没有修改：{reason}', { reason: plan.reason }) });
    else if (plan.kind === 'do') void runAll(plan.actions, plan.summary);
    else if (plan.kind === 'confirm') {
      setChoice(0);
      setConfirm(plan);
    }
  };
  const filtering = isFiltering(parsed);
  // GitHub#622: the issues shown only because a matched PR goes under them, in the layout shown
  const carriedCount = table ? table.carriedCount : view.layout === 'board' ? board.carriedCount : 0;
  const hasText = parsed.clauses.some((c) => c.kind === 'text');

  const ended = board.columns.filter((c) => c.ended);
  const shown = board.columns.filter((c) => !c.ended);
  // GitHub#297: with swimlanes, a column is at most half of the board's visible height, and never so tall
  // that this lane's head plus the next lane's head stop fitting in what is left of the board (the window
  // size and every bar above count, as they shrink the board); only below LANE_COL_MIN does it stop shrinking
  const laneFolded = new Set(state.laneFolds);
  const boardRef = useRef<HTMLDivElement>(null);
  const [laneMax, setLaneMax] = useState<number | null>(null);
  const withLanes = view.layout === 'board' && board.lanes !== null;
  const laneShape = board.lanes ? `${board.lanes.join('\n')}\u0000${state.laneFolds.join('\n')}` : '';
  useLayoutEffect(() => {
    const el = boardRef.current;
    if (!withLanes || !el) return;
    const measure = () => setLaneMax(laneColumnMax(el));
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [withLanes, laneShape]);
  // GitHub#522: once per opening of the floating detail, its item is brought into view left of the panel —
  // as soon as it is drawn (a notification clicked before the data was read: when it arrives; in a folded
  // lane: when unfolded). Never again for that opening: a later render must not pull the board back.
  const areaRef = useRef<HTMLDivElement>(null);
  const revealed = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (floatKey === null || floatOpening === null || revealed.current === floatOpening) return;
    const area = areaRef.current;
    const el = area?.querySelector<HTMLElement>('[data-open-item="yes"]');
    if (!area || !el || !isShown(el)) return;
    revealed.current = floatOpening;
    const panel = area.closest('[data-testid="board"]')?.querySelector('.detail.floating');
    revealBeside(el, panel ? panel.getBoundingClientRect().left : null);
  });
  // GitHub#777: the narrow layout shows one column at a time — the row scrolls sideways a whole column at a
  // time (a swipe), and the chips above the board name the columns and jump to one
  const [colShown, setColShown] = useState<string | null>(null);
  const trackColumn = (row: HTMLElement) => {
    const cols = [...row.querySelectorAll<HTMLElement>(':scope > [data-testid="column"]')];
    let best: HTMLElement | null = null;
    for (const c of cols) if (!best || Math.abs(c.offsetLeft - row.scrollLeft) < Math.abs(best.offsetLeft - row.scrollLeft)) best = c;
    const key = best?.dataset.key ?? null;
    if (key !== colShown) setColShown(key);
  };
  const showColumn = (key: string) => {
    setColShown(key);
    for (const row of boardRef.current?.querySelectorAll<HTMLElement>('.columns') ?? []) {
      const c = row.querySelector<HTMLElement>(`:scope > [data-testid="column"][data-key="${CSS.escape(key)}"]`);
      if (c) row.scrollTo({ left: c.offsetLeft, behavior: 'auto' });
    }
  };
  const renderRow = (lane: string | null) => {
    const pick = (c: Column) => (lane ? c.cards.filter((x) => x.lane === lane) : c.cards);
    return (
      <div className="columns" onScroll={narrow ? (e) => trackColumn(e.currentTarget) : undefined}>
        {ended.length > 0 &&
          // GitHub#777: in the narrow layout the ended iterations open from their chip instead
          (showEnded ? (
            ended.map((c) => <ColumnView key={c.key} col={c} cards={pick(c)} mode={board.mode} ops={ops} onDrop={onDrop} />)
          ) : narrow ? null : (
            <button className="column ended-group" data-testid="ended-group" onClick={() => setShowEnded(true)}>
              {t('已结束的迭代（{n} 个 · {cards} 张）', { n: ended.length, cards: ended.reduce((n, c) => n + pick(c).length, 0) })}
              <div className="small muted">{t('点开展开')}</div>
            </button>
          ))}
        {shown.map((c) => (
          <ColumnView key={c.key} col={c} cards={pick(c)} mode={board.mode} ops={ops} onDrop={onDrop} />
        ))}
        {/* the floating detail covers the right of the board: room to scroll any column out from under it (#155) */}
        {floatKey && <div className="detail-spacer" data-testid="detail-spacer" aria-hidden="true" />}
      </div>
    );
  };

  return (
    <div className="board-page" data-testid="board">
      {/* GitHub#467: the tools live in the window's one top row (TopBar), also while a detail tab is in front */}
      {tools &&
        createPortal(
          <>
            <div
              className={`search${searchOpen ? ' open' : ' mini'}`}
              data-testid="search-box"
              data-open={searchOpen ? 'yes' : 'no'}
              // a press anywhere on the small box opens it (the icon too, not only the text)
              onMouseDown={(e) => {
                if (e.target === searchBox.current) return;
                e.preventDefault();
                searchBox.current?.focus();
              }}
            >
              <Icon name="search" />
              <input
                data-testid="search"
                ref={searchBox}
                type="search"
                value={query}
                aria-label={t('搜索或筛选')}
                placeholder={searchOpen ? t('搜索标题、编号、标签，或用 GitHub 写法：label:bug assignee:@me') : t('搜索（{key}）', { key: keyText('search') })}
                title={t('写法同 GitHub 网页：label:bug -status:Done iteration:@current assignee:@me')}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setSearchOpen(false)}
                onKeyDown={(e) => {
                  // Esc folds the box away and keeps its text (a search field's own Esc would empty it)
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    searchBox.current?.blur();
                  }
                }}
                onChange={(e) => {
                  // GitHub#467: typed in while a detail tab is in front: the board comes to the front to show the result
                  onFront?.(true);
                  setQuery(e.target.value);
                }}
              />
            </div>
            <div className="hdr-right">
              {/* GitHub#324: the oldest check, not "GitHub answered"; the hover has every source's two times */}
              {/* GitHub#733: a round that stopped moving shows here too — also before any check succeeded */}
              {header && (
                <span
                  className={`sync-status${writesEnabled(sync) ? '' : ' offline'}${failed.length ? ' partial' : ''}${header.stall ? ' stalled' : ''}`}
                  data-testid="sync-status"
                  title={hoverLines(sync, labelOf, now).join('\n')}
                  {...verbatimParts('github', state.sources.map((s) => labelOf(s.key)))}
                >
                  <span className="dot" />
                  <span className="sync-text">
                    {header.text}
                    {header.stall && (
                      <>
                        {header.text !== null && ' · '}
                        <b className="sync-stall" data-testid="sync-stall">
                          {header.stall}
                        </b>
                      </>
                    )}
                  </span>
                </span>
              )}
              {okShown && (
                <span className="reread-ok" data-testid="sync-reread-ok" role="status">
                  <Icon name="check" />
                  {REREAD_OK_TEXT}
                </span>
              )}
              {trouble && <SyncTroubleButton trouble={trouble} describe={describeFailed} retryOf={(f) => retryText(f, now)} appKind={state.signedInAppKind} sync={state.sync} reread={reread} />}
              {/* never greyed out while a round runs (GitHub#217): a click starts over */}
              <button
                className={`icon-btn${sync.syncing ? ' spinning' : ''}`}
                data-testid="refresh"
                data-syncing={sync.syncing ? 'yes' : 'no'}
                aria-label={sync.syncing ? t('同步中…（点一下重新同步）') : t('刷新')}
                title={sync.syncing ? t('同步中…（点一下：放弃这一轮，重新同步，{key}）', { key: keyText('sync') }) : t('刷新（马上同步一轮，{key}）', { key: keyText('sync') })}
                onClick={() => api().restartSync()}
              >
                <Icon name="refresh" />
              </button>
              <button
                className="primary icon-only"
                data-testid="write-entry"
                aria-label={t('新建 issue')}
                disabled={!canWrite}
                title={writesEnabled(sync) ? (state.sources.length ? t('新建 issue（{key}）', { key: keyText('newIssue') }) : t('先添加数据来源')) : t('离线时不能修改')}
                data-offline={writesEnabled(sync) ? 'no' : 'yes'}
                onClick={() => {
                  onFront?.();
                  setNewIssue(true);
                }}
              >
                <Icon name="plus" />
              </button>
              <button
                className="icon-btn"
                onClick={() => {
                  onFront?.();
                  onSettings();
                }}
                data-testid="open-settings"
                aria-label={t('设置')}
                title={t('设置（{key}）', { key: keyText('settings') })}
              >
                <Icon name="gear" />
              </button>
              {narrow && (
                <button className={`icon-btn${barOpen ? ' on' : ''}`} data-testid="narrow-more" aria-expanded={barOpen} aria-label={t('视图选项')} title={t('视图选项')} onClick={() => setBarOpen(!barOpen)}>
                  <Icon name="more" />
                </button>
              )}
              {state.viewer && (
                <span className="viewer" title={t('已登录 {viewer}', { viewer: state.viewer })} {...verbatimParts('github', [state.viewer])}>
                  <Avatar login={state.viewer} size={28} />
                </span>
              )}
            </div>
          </>,
          tools,
        )}

      {/* second row: how this view is laid out */}
      <div className={`vbar${compactBar ? ' compact' : ''}`} data-testid="vbar" data-open={!narrow || barOpen ? 'yes' : 'no'}>
        <div className="seg" data-testid="layout">
          {(['board', 'table', 'graph'] as Layout[]).map((l) => (
            <button key={l} className={view.layout === l ? 'on' : ''} data-value={l} title={t('{label}（{key}）', { label: layoutLabel(l), key: keyText(LAYOUT_KEY[l]) })} onClick={() => api().setView({ layout: l })}>
              <Icon name={l} />
              {layoutLabel(l)}
            </button>
          ))}
        </div>
        {view.layout === 'board' && (
          <>
            <label className="inline">
              {t('分列')}
              <select data-testid="mode" value={view.mode} onChange={(e) => api().setView({ mode: e.target.value as ColumnMode })}>
                {MODES.map((m) => (
                  <option key={m} value={m}>
                    {modeLabel(m)}
                  </option>
                ))}
              </select>
            </label>
            <label className="toggle">
              <input type="checkbox" data-testid="swimlanes" checked={view.swimlanes} onChange={(e) => api().setView({ swimlanes: e.target.checked })} />
              {t('按仓库分泳道')}
            </label>
          </>
        )}
        <MineFilterButton filter={state.mineFilter} viewer={state.viewer} items={data.items} onChange={(patch) => void Promise.resolve(api().setMineFilter(patch)).catch(() => undefined)} />
        {/* GitHub#721: keeps 「只看我的」 apart from the "显示已关闭" switch that follows it */}
        <span className="vbar-sep" data-testid="mine-filter-sep" aria-hidden="true" />
        <label
          className={`toggle${statesInSearch ? ' disabled' : ''}`}
          data-testid="show-closed-toggle"
          data-view={closedKey}
          title={
            statesInSearch
              ? t('搜索框已经指定了开 / 关状态（is:open、is:closed、is:merged），以搜索框为准')
              : t('打开后连已关闭、已合并的条目一起显示。只限已读到的条目：仓库来源第一次同步读仓库里全部的 issue / PR（多早关闭的都算），之后一直留着，大约每小时再读一遍全部历史；Project 来源读看板上的全部条目。\n看板、表格、依赖图，以及顶栏每个数点亮时，各记一份；看板按流程分列时另记一份，默认打开。')
          }
        >
          <input
            type="checkbox"
            data-testid="show-closed"
            checked={statesInSearch ? false : closedOn}
            disabled={statesInSearch}
            onChange={(e) => api().setView({ showClosed: { [closedKey]: e.target.checked } })}
          />
          {t('显示已关闭')}
          {litEntry && tNode('（{name}）', { name: tallyName(litEntry).own ? <Verbatim from="user">{litEntry.name}</Verbatim> : tallyName(litEntry).text })}
        </label>
        {/* GitHub#741: between 「显示已关闭」 and 「视图设置」; one switch for every layout */}
        {/* GitHub#762: the same thin line as after 「只看我的」, so this switch is not read as belonging to the text before it */}
        {!parkedOff && <span className="vbar-sep" data-testid="show-parked-sep" aria-hidden="true" />}
        {!parkedOff && (
          <label
            className={`toggle${parkedInSearch ? ' disabled' : ''}`}
            data-testid="show-parked-toggle"
            title={
              parkedInSearch
                ? t('搜索框已经指定了暂缓标签（点亮了「稍后处理」，或写了这个标签），以搜索框为准')
                : t('关掉后，挂着暂缓标签的条目（设置 →「流程标签」的「暂缓」一格，按各仓库自己的名字认）不在看板、表格里列出，也不随别的条目带出来；依赖图只在它们和别的条目有关系时淡色画出。搜索框写了这个标签时以搜索框为准。\n看板、表格、依赖图共用这一个开关。')
            }
          >
            <input
              type="checkbox"
              data-testid="show-parked"
              checked={view.showParked}
              disabled={parkedInSearch}
              onChange={(e) => api().setView({ showParked: e.target.checked })}
            />
            {t('显示稍后处理')}
          </label>
        )}
        {view.layout !== 'graph' && (
          <button data-testid="open-view-panel" className={`${panel ? 'on' : 'ghost'}${compactBar ? ' vbar-icon' : ''}`} onClick={() => setPanel(!panel)} title={t('视图设置')}>
            <Icon name="sliders" />
            <span className={compactBar ? 'sr-only' : undefined}>{t('视图设置')}</span>
          </button>
        )}
        <span className="vbar-count">
          {graph ? (
            <span data-testid="graph-count">
              {t('显示 {entries} 个有关系的条目 · 共 {total} 个条目', { entries: graph.entries, total: data.items.length })}
            </span>
          ) : (
            <TallyBar
              entries={tally}
              lit={lit}
              onPick={clickTally}
              tip={(e, on) =>
                [
                  `${tallyCountText(e)} · ${e.query === null ? t('这个标签名写不进搜索框（含双引号，或以 < > 开头），不能点开筛选') : on ? t('再点一下回到之前的搜索') : t('点一下只看这些')}`,
                  t('当前来源共 {n} 个条目', { n: data.items.length }),
                  ...(mineOn ? [t('{label}：其中 {n} 个', { label: mineLabel(state.mineFilter, state.viewer), n: pool.length })] : []),
                  ...(parkedHidden > 0 ? [t('另有 {n} 个稍后处理的条目没显示（打开「显示稍后处理」查看）', { n: parkedHidden })] : []),
                  ...(filtering ? [t('搜索命中 {n} 条', { n: table?.matchCount ?? items.length })] : []),
                  ...(filtering && table && table.pulledCount > 0 ? [t('另有 {n} 个子 issue 随父 issue 显示', { n: table.pulledCount })] : []),
                  ...(filtering && carriedCount > 0 ? [t('另有 {n} 个 issue 随命中的 PR 显示', { n: carriedCount })] : []),
                ].join('\n')
              }
            />
          )}
          <span data-testid="item-total" className="sr-only">
            {t('{n} 个条目', { n: data.items.length })}
          </span>
        </span>
        <button className={`ghost${compactBar ? ' vbar-icon' : ''}`} onClick={onKeysHelp} data-testid="open-shortcuts" title={t('快捷键一览（{key}）', { key: keyText('help') })}>
          <span className={compactBar ? 'sr-only' : undefined}>{t('快捷键')} </span>
          <kbd>?</kbd>
        </button>
      </div>
      {/* everything under the view bar */}
      <div className="below-bar">
      <div className={`board-bars${floatKey ? ' beside-detail' : ''}`} data-testid="board-bars">
      <WarnBar kind="filter-unsupported" warn={warn}>
        {tNode('{words}本客户端不支持，已忽略，结果可能比 GitHub 网页上多。', {
          words: (
            <>
              {parsed.unsupported.map((w, i) => (
                <span key={i}>{tNode('「{name}」', { name: <Verbatim from="user">{w}</Verbatim> })}</span>
              ))}
            </>
          ),
        })}
      </WarnBar>
      {hasText && <div className="small muted hint">{t('文字只搜标题、编号和标签名，不搜正文和评论。')}</div>}
      {view.imported && view.imported.notes.length > 0 && (
        <div className="banner info" data-testid="import-notes">
          {view.imported.viewName
            ? tNode('导入网页视图「{view}」时，有些设置本客户端做不到：{notes}', { view: <Verbatim from="github">{view.imported.viewName}</Verbatim>, notes: view.imported.notes.join(t('；')) })
            : t('导入网页视图时，有些设置本客户端做不到：{notes}', { notes: view.imported.notes.join(t('；')) })}
          <button className="link" data-testid="import-notes-dismiss" onClick={() => api().setView({ imported: { ...view.imported!, notes: [] } })}>
            {t('知道了')}
          </button>
        </div>
      )}
      {panel && view.layout !== 'graph' && <ViewSettingsPanel view={view} />}

      <UpdateReadyBar update={state.update} />
      <UpdateInstalledBar update={state.update} />
      <WarnBar kind="offline" warn={warn}>
        {sync.offlineReason
          ? tNode('离线：{why} · {data} · 每分钟自动重试，点刷新可立刻重试。修改功能暂不可用。', { why: <Verbatim from="system">{sync.offlineReason}</Verbatim>, data: offlineDataText(sync, now) })
          : t('离线 · {data} · 每分钟自动重试，点刷新可立刻重试。修改功能暂不可用。', { data: offlineDataText(sync, now) })}
      </WarnBar>
      <WarnBar kind="sync-problem" warn={warn}>
        {sync.problemSaid ? <SaidText said={sync.problemSaid} /> : sync.problem}
      </WarnBar>
      <WarnBar kind="board-notify-problem" warn={warn}>
        {tNode('macOS 没有让 Cavil Loop 弹出通知（{why}）。请打开「系统设置 → 通知 → Cavil Loop」，打开「允许通知」；角标照常显示。', { why: <Verbatim from="system">{state.notifyProblem}</Verbatim> })}
      </WarnBar>
      <ResultBanner note={note} testid="board-action-result" onExpire={() => setNote(null)} onClose={() => setNote(null)} />
      {view.layout === 'board' && board.notice && !guide && (
        <div className="banner info" data-testid="board-notice">
          {tKey(board.notice)}
        </div>
      )}
      {/* GitHub#689: 「只看我的」 is in effect and nothing passes — say so (in every layout), or an empty list
          reads as data gone; the switch is kept across restarts, so this can be the first thing seen */}
      {mineOn && items.length === 0 && data.items.length > 0 && !guide && !special && (
        <div className="banner info" data-testid="mine-empty">
          {/* GitHub#746: with other accounts picked the switch is about more than the signed-in account */}
          {mineOthers
            ? t('已开「只看」：没有符合面板里所选条件、并且符合其余筛选条件的条目。')
            : t('已开「只看我的」：没有当前账号提出或被指派、并且符合其余筛选条件的条目。')}
          <button className="link" data-testid="mine-empty-off" onClick={() => void Promise.resolve(api().setMineFilter({ on: false })).catch(() => undefined)}>
            {mineOthers ? t('关掉「只看」') : t('关掉「只看我的」')}
          </button>
        </div>
      )}
      {guide && (
        <div className="center-guide" data-testid="empty">
          <EmptyGuide guide={guide} state={state} labelOf={nameOf} onSettings={onSettings} />
        </div>
      )}

      </div>
      <div className="board-area" ref={areaRef}>
      {graph ? (
        <GraphView
          model={graph}
          items={data.items}
          sources={state.sources
            .filter((s) => selected.has(s.key))
            .map((s): GraphSourceInfo => ({
              key: s.key,
              label: labelOf(s.key),
              name: nameOf(s.key),
              status: sync.sources.find((x) => x.sourceKey === s.key) ?? null,
              unknown: (data.relationsUnknown ?? []).includes(s.key),
              unknownItems: data.items.filter((i) => i.relations === undefined && i.sources.includes(s.key)).length,
            }))}
          syncing={sync.syncing}
          now={now}
          dark={dark}
          onOpen={openItem}
          keys={detailKey === null}
        />
      ) : view.layout === 'table' ? (
        <TableView
          items={items}
          projects={data.projects}
          view={view}
          today={today}
          now={now}
          canWrite={canWrite}
          onOpen={openItem}
          onNote={setNote}
          canCreate={canWrite}
          createTitle={writesEnabled(sync) ? (state.sources.length ? t('在这一组新建 issue，带上这一组的字段') : t('先添加数据来源')) : t('离线时不能修改')}
          onNewInGroup={(g) => setNewIssue({ preset: g.preset, title: g.title, items: g.rows.map((r) => r.item), section: table?.repos?.find((r) => r.key === g.section)?.title ?? table?.slice ?? null })}
          folds={state.tableFolds}
          onDropPlan={applyPlan}
          repoOrder={state.repoOrder}
          table={table ?? undefined}
          pinnedLabels={pinned}
          openKey={floatKey}
          viewer={state.phase === 'ready' ? state.viewer : null}
          lists={lists}
        />
      ) : (
      <>
      {narrow && board.columns.length > 0 && (
        <div className="column-chips" data-testid="column-chips" role="tablist" aria-label={t('看板的列')}>
          {ended.length > 0 && !showEnded && (
            <button type="button" className="chip" data-testid="ended-chip" onClick={() => setShowEnded(true)}>
              {t('已结束的迭代（{n} 个 · {cards} 张）', { n: ended.length, cards: ended.reduce((n, c) => n + c.cards.length, 0) })}
            </button>
          )}
          {(showEnded ? [...ended, ...shown] : shown).map((c, i, all) => {
            // the row starts at its first column; a column gone since (the board changed) is no longer the one shown
            const on = (all.some((x) => x.key === colShown) ? colShown : all[0].key) === c.key;
            return (
              <button key={c.key} type="button" role="tab" aria-selected={on} className={on ? 'chip on' : 'chip'} data-testid="column-chip" data-key={c.key} onClick={() => showColumn(c.key)}>
                {isOwnColumn(c.key) ? tKey(c.title) : <Verbatim from="github">{c.title}</Verbatim>} <span className="count">{c.cards.length}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className={`board${board.lanes ? ' with-lanes' : ''}`} ref={boardRef} style={laneMax ? ({ '--lane-col-max': `${laneMax}px` } as CSSProperties) : undefined}>
        {board.lanes
          ? board.lanes.map((lane) => {
              // GitHub#297: each repository scrolls on its own (sideways in the row, up and down in each column) and folds to its head
              const isFolded = laneFolded.has(lane);
              const count = board.columns.reduce((n, c) => n + c.cards.filter((x) => x.lane === lane).length, 0);
              return (
                <div className={`lane${isFolded ? ' folded' : ''}`} key={lane} data-testid="lane" data-lane={lane} data-folded={isFolded ? '' : undefined}>
                  {/* GitHub#398: the head row holds the fold / drag button and, next to it, the link to the repository's GitHub page */}
                  <div className="lane-head-row" data-testid="lane-head">
                  <button
                    className="lane-head"
                    data-testid="lane-toggle"
                    aria-expanded={!isFolded}
                    title={isFolded ? t('点一下展开这个仓库；拖动调整仓库顺序') : t('点一下收起这个仓库；拖动调整仓库顺序')}
                    onClick={() => void Promise.resolve(api().setLaneFold(lane, !isFolded)).catch(() => undefined)}
                    {...laneDrag.props(lane)}
                  >
                    <span className="lane-mark" aria-hidden="true">
                      {isFolded ? '▸' : '▾'}
                    </span>
                    <Icon name="repo" size={14} />
                    <span className="lane-name"><Verbatim from="github">{lane}</Verbatim></span>
                    <span className="count" data-testid="lane-count">
                      {count}
                    </span>
                  </button>
                  <RepoWebLink repo={lane} />
                  </div>
                  {!isFolded && renderRow(lane)}
                </div>
              );
            })
          : renderRow(null)}
      </div>
      </>
      )}
      </div>
      {floatPanel}
      </div>
      {moving && (
        <MoveSheet
          item={moving.card.item.key}
          from={moving.from}
          columns={board.columns.map((c) => ({ key: c.key, title: c.title, own: isOwnColumn(c.key), count: c.cards.length }))}
          onPick={moveTo}
          onClose={() => setMoving(null)}
        />
      )}
      {newIssue && (
        <NewIssueDialog
          state={state}
          data={data}
          group={newIssue === true || 'draft' in newIssue ? undefined : newIssue}
          draft={newIssue !== true && 'draft' in newIssue ? newIssue.draft : undefined}
          onClose={() => setNewIssue(false)}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={t('加入看板？')}
          confirmLabel={t('加入并设置')}
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={async () => {
            const c = confirm.choices[choice];
            await runAll([c.action], t('已加入看板「{board}」', { board: c.projectTitle }));
            setConfirm(null);
          }}
        >
          <p data-testid="confirm-question">{confirm.question}</p>
          {confirm.choices.length > 1 && (
            <select data-testid="confirm-project" value={choice} onChange={(e) => setChoice(Number(e.target.value))}>
              {confirm.choices.map((c, i) => (
                <option key={c.projectKey} value={i} data-verbatim="github">
                  {c.projectTitle}
                </option>
              ))}
            </select>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
