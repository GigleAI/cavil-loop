import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AppState, BoardData, EditMark } from '../shared/types';
import { ISSUE_CLOSE_REASONS, type IssueCloseReason, type ItemDetail, type MergeMethod, type RepoAssignees, type RepoOptions, type WriteAction, type WriteResult } from '../shared/actions';
import { writesEnabled } from '../data/board';
import { api } from './api';
import { ConfirmDialog } from './ConfirmDialog';
import { pickMergeMethod } from '../shared/mergePrefs';
import { PREVIEW_SANDBOX, TIMELINE_SANDBOX, frameBoxes, timelineDocument, previewDocument, escapeHtml, type FrameView, type Unfold } from './detailHtml';
import { drawAgain, drawDiagram, type DrawResult } from './diagramHost';
import { diagramSources } from './diagramBlocks';
import { imageFailureText, parseReleaseImage } from '../shared/images';
import { renderedTaskBoxes } from '../data/taskList';
import { hasWords, quoteText, selectionMarkdown, withQuote } from '../data/quote';
import { Person } from './Avatar';
import { usePanelWidth } from './panelWidth';
import { labelStyle, useDarkMode } from './colors';
import { Icon } from './Icons';
import { createOpenSession, type OpenSession } from './openSession';
import { KindBadge } from './KindBadge';
import { hidesPanel, pressAt, releaseAt, releaseOfClick, type Press, type Release } from './outsideClick';
import { frameFindEscape, frameKey, setFrameQuote, takeFrameQuote, useLayer, useShortcuts } from './keyboard';
import { addFindFrame, findFrameFound, findFrameReady, type FrameHost } from './findInPage';
import { LabelPicker } from './LabelPicker';
import { AssigneePicker } from './AssigneePicker';
import { sameLogin } from '../shared/assignees';
import { pinnedLabels } from '../shared/pickOrder';
import { blockedLabelsFor, handBackFor } from '../shared/repoLabels';
import { renameLockOf, renameLockText } from '../shared/labelRename';
import { ZOOM_FRAME_KEYS, frameForward, isMac, keyText } from './shortcuts';
import { fingerInput, useNarrow } from './narrow';
import { copyText, isImageOnlyPaste, pasteImageNote } from './pasteImage';
import { freshMark, sameDetail, shouldAutoRefresh } from './autoRefresh';
import { IterationOptions, localToday } from './iterationOptions';
import { opDraftLeft, opLockOf, opReusableDraft, opText, type OpRecord } from '../shared/ops';
import { sendHolds, sendSlot, sendTakeable, sendTakeText } from '../shared/sends';
import { BlockedDialog } from './BlockedDialog';
import { entryState } from '../shared/blocked';
import { handOffCommentFor, shownHandOffComment } from '../shared/handoff';
import { pickHandoffTicks } from '../data/handoffTicks';
import type { AutoCloseKind } from '../shared/tabs';
import { editsTone, resultTone } from '../shared/noticeTone';
import { useAutoDismiss } from './autoDismiss';
import { prStatusIcons, type PrTone } from './prStatus';
import { getLang, t, tKey, zhKey } from '../shared/i18n';
import { tNode } from './tNode';
import { Verbatim, saidParts, verbatimParts } from './Verbatim';
import { ItemRef } from './ItemRef';

// Chinese keys, shown with tKey
const METHOD_LABEL: Record<MergeMethod, string> = { merge: zhKey('合并提交（merge commit）'), squash: zhKey('压成一个提交（squash）'), rebase: zhKey('变基（rebase）') };
const CLOSE_REASON: Record<IssueCloseReason, { name: string; hint: string }> = {
  completed: { name: zhKey('已完成'), hint: zhKey('做完了 / 问题已解决') },
  not_planned: { name: zhKey('不计划'), hint: zhKey('不做了、不是问题') },
};
/** GitHub#322: clicks on these in the reply card do their own thing; a click anywhere else there goes to the reply box */
const CARD_OWN_CLICK = 'button, select, a, input, textarea, label, summary, iframe, [tabindex], [contenteditable]';
/** GitHub#898: how far the reply box may always grow with its text, about four lines, however little room the window has (its least height, one line, is the stylesheet's) */
const REPLY_GROW_PX = 96;
/** the floating panel's own "put it away" button: not "关闭", which on an issue / PR means closing it on GitHub (GitHub#180) */
const hideLabel = () => t('收起 ›');
const hideTitle = () => t('收起（或点面板以外的地方、按 Esc；回复框里有没发出的文字时都不收起；点过讨论后，先点一下讨论以外的地方再按 Esc）');

/**
 * GitHub#397: what a tab's detail holds that was not sent yet. Only one detail is mounted (the tab
 * in front); the window keeps this per tab, so switching tabs never drops typed text.
 */
export interface TabDraft {
  reply: string;
  /** the reply box holds an operation's kept comment (GitHub#250) */
  replyFromOp: string | null;
  editing: { entryId: string; kind: 'body' | 'comment'; url: string; source: string; text: string } | null;
  titleEdit: { seen: string; text: string } | null;
  /**
   * GitHub#633: the reply box's draft number (see `nextReplyDraft`), kept with the text so a detail mounted
   * again from this draft is the same draft — and a hand-over accepted after its detail went away can clear
   * exactly the draft it took. Absent in a draft from before.
   */
  replyVer?: number;
}

/**
 * GitHub#633: draft numbers of the reply box, one sequence for the whole window: a number is never reused,
 * not even by another detail mounted later, so "the draft that went with the operation" can be told
 * from any later text, the same words included.
 */
let replyDraftSeq = 0;
export const nextReplyDraft = (): number => ++replyDraftSeq;

/** GitHub#633: a hand-over the client accepted, as the detail it was started from reports it to the window */
export type HandOffStart = { kind: 'handBack' | 'autopilot'; sentVer: number | null };

/** Text that closing the tab would lose. */
export function draftDirty(d: TabDraft | null | undefined): boolean {
  if (!d) return false;
  return d.reply.trim() !== '' || (d.editing !== null && d.editing.text !== d.editing.source) || (d.titleEdit !== null && d.titleEdit.text !== d.titleEdit.seen);
}

export type ResultNote = { kind: 'ok' | 'error' | 'warn'; text: string };

export function noteOf(r: WriteResult, okText: string): ResultNote {
  if (!r.ok) return { kind: 'error', text: `${r.error ?? t('没有成功')}` };
  if (r.warning) return { kind: 'warn', text: t('{done}。注意：{warning}', { done: okText, warning: r.warning }) };
  return { kind: 'ok', text: okText };
}

/**
 * GitHub#488: what a write's caller still says itself. A field change the controller recorded (`held`) is
 * said by the field (saved) and by the window's notice area (failed / not confirmed): nothing here, unless
 * it went through with a warning (a re-read that failed). Anything else: as `noteOf`.
 */
export function resultNote(r: WriteResult, okText: string): ResultNote | null {
  if (r.held && (!r.ok || !r.warning)) return null;
  return noteOf(r, okText);
}

/** how long a plain success note stays when its bar opts in (GitHub#256; 5 s since GitHub#279) */
export const NOTE_AUTO_DISMISS_MS = 5_000;

export function ResultBanner({
  note,
  testid,
  onExpire,
  onClose,
}: {
  note: ResultNote | null;
  testid: string;
  /** GitHub#256: clears a plain success note after 5 s; warnings and errors stay */
  onExpire?: () => void;
  /** GitHub#323: an × that puts the note away, whatever its kind (only closes the bar: nothing is sent or abandoned) */
  onClose?: () => void;
}) {
  const auto = useAutoDismiss(!!note && note.kind === 'ok' && !!onExpire, NOTE_AUTO_DISMISS_MS, () => onExpire?.(), note);
  if (!note) return null;
  // GitHub#357: green when it went through (and then it goes by itself: every caller passes onExpire)
  return (
    <div className={`banner ${resultTone(note.kind)}`} data-testid={testid} data-kind={note.kind} {...auto}>
      <Icon name={note.kind === 'ok' ? 'check' : 'warn'} />
      <span className="banner-text">{note.text}</span>
      {onClose && (
        <button className="banner-close" aria-label={t('关闭提示')} title={t('关闭提示')} data-testid={`${testid}-close`} onClick={onClose}>
          <Icon name="x" />
        </button>
      )}
    </div>
  );
}

/** GitHub#229: what a change on its way says next to its field. */
export const EDIT_WORDS: Record<EditMark['status'], string> = {
  saving: zhKey('保存中…'),
  verifying: zhKey('已保存，待核对'),
  observing: zhKey('已保存，观察中'),
  unconfirmed: zhKey('没确认'),
  failed: zhKey('没保存上'),
};

/** The small status next to a milestone / status / iteration that is on its way (the others are listed above the fields). */
function EditStatus({ mark, field }: { mark: EditMark | null; field: EditMark['field'] }) {
  if (!mark || mark.status === 'failed' || mark.status === 'unconfirmed') return null;
  return (
    <span className="saving" data-testid="edit-status" data-field={field} data-edit={mark.status}>
      {mark.status === 'saving' && <span className="spin" aria-hidden="true" />}
      {tKey(EDIT_WORDS[mark.status])}
    </span>
  );
}

function at(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * GitHub#229: the changes of this item that need the user — not saved (GitHub refused, or
 * it read back an earlier change's value) or not confirmed (no answer). Each shows what the
 * user wants beside what GitHub holds, and offers to send it again or give it up. A resend
 * reads GitHub first and is held back when somebody changed it (or it could not be read):
 * then only an explicit "overwrite anyway" / "send anyway" sends it.
 */
export function EditIssues({ marks, canWrite, resending, about }: { marks: EditMark[]; canWrite: boolean; resending: readonly string[]; /** GitHub#488: in the notice area — which item, and the way to open it */ about?: React.ReactNode }) {
  const [working, setWorking] = useState<string | null>(null);
  const open = marks.filter((m) => m.status === 'failed' || m.status === 'unconfirmed');
  if (!open.length) return null;
  // GitHub#357: blue while a resend of one of them is running (the fact is the controller's, so the board's bar agrees)
  const sending = open.some((m) => resending.includes(m.id));
  const tone = editsTone(sending);
  const go = async (id: string, fn: () => Promise<unknown>) => {
    setWorking(id);
    try {
      await fn();
    } finally {
      setWorking(null);
    }
  };
  return (
    <div className={`banner ${tone} edit-issues`} data-testid="edit-issues" data-kind={tone}>
      {sending ? <span className="spin" aria-hidden="true" /> : <Icon name="warn" />}
      <div className="banner-text">
        {about}
        <b>{open.some((m) => m.status === 'failed') ? t('{n} 处修改没保存上', { n: open.length }) : t('{n} 处修改没确认', { n: open.length })}</b>
        {sending && <span data-testid="edit-issues-sending">{t('；正在重新发送…')}</span>}
        {open.map((m) => (
          <div key={m.id} className="edit-issue" data-testid="edit-issue" data-id={m.id} data-edit={m.status} data-field={m.field}>
            <div>
              {m.field === 'label' || m.field === 'assignee'
                ? tNode('你要{target}', { target: <b data-testid="edit-target">{m.targetText}</b> })
                : tNode('你要设成：{target}', { target: <b data-testid="edit-target">{m.targetText}</b> })}{' '}
              <span className="muted small">{m.status === 'failed' ? t('没保存上') : t('没确认')}</span>
            </div>
            <div className={`small${m.changedByOthers ? ' err' : ''}`} data-testid="edit-github">
              {!m.github
                ? t('GitHub 现在：还没读到')
                : 'unreadable' in m.github
                  ? t('GitHub 现在：读不到（{reason}），没法确认有没有人改过', { reason: m.github.unreadable })
                  : m.changedByOthers
                    ? t('GitHub 现在：{value}（{time} 读到），你改之后有人改过', { value: m.github.text, time: at(m.github.at) })
                    : t('GitHub 现在：{value}（{time} 读到）', { value: m.github.text, time: at(m.github.at) })}
            </div>
            {m.failure && (
              <div className="small" data-testid="edit-failure">
                {m.failure}
              </div>
            )}
            {m.hold && (
              <div className="small err" data-testid="edit-hold">
                {m.hold.text}
              </div>
            )}
            <div className="row" style={{ margin: '2px 0 0' }}>
              {m.hold ? (
                <button className="link" data-testid="edit-force" disabled={!canWrite || working !== null || sending} onClick={() => void go(m.id, () => api().resendEdit(m.id, true))}>
                  {m.hold.kind === 'changed' ? t('仍然覆盖') : t('仍然发送')}
                </button>
              ) : (
                <button className="link" data-testid="edit-resend" disabled={!canWrite || working !== null || sending} onClick={() => void go(m.id, () => api().resendEdit(m.id))}>
                  {t('重新发送')}
                </button>
              )}
              <button
                className="link"
                data-testid="edit-abandon"
                disabled={working !== null}
                title={t('不再显示这处修改，显示 GitHub 上的值；没确认的那次请求如果之后才执行，下一次同步会如实显示 GitHub 的值')}
                onClick={() => void go(m.id, () => api().abandonEdit(m.id))}
              >
                {t('放弃')}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** GitHub#205: an image was pasted where it cannot be uploaded from; offer the web page instead. */
export function PasteImageNotice({
  copied,
  onWeb,
  onDismiss,
  webLabel = t('到 GitHub 网页上继续写'),
  webBlocked = '',
  text,
  extra,
}: {
  copied: boolean | null;
  /** absent: no way on to the web page in this state (`extra` holds what there is) */
  onWeb?: () => void;
  onDismiss: () => void;
  webLabel?: string;
  /** why the web page cannot be opened yet ('' = it can) — GitHub#245: the hand-over labels are still being read */
  webBlocked?: string;
  /** GitHub#899: the new-issue dialog words each step itself; absent = the plain "cannot upload" words */
  text?: string;
  /** GitHub#899: buttons between the web page's and 知道了 */
  extra?: React.ReactNode;
}) {
  return (
    <div className="banner warn paste-image" data-testid="paste-image-note">
      <Icon name="warn" />
      <span className="banner-text">
        {text ?? pasteImageNote()}
        {copied === true && ` ${t('你写的文字已复制，在网页上粘贴后再贴图。')}`}
        {copied === false && ` ${t('没能复制你写的文字，请先手动复制。')}`}
      </span>
      {onWeb && (
        <button data-testid="paste-image-web" onClick={onWeb} disabled={Boolean(webBlocked)} title={webBlocked || undefined}>
          {webLabel}
        </button>
      )}
      {extra}
      <button className="ghost" data-testid="paste-image-dismiss" onClick={onDismiss}>
        {t('知道了')}
      </button>
    </div>
  );
}

/** GitHub#260: a plain success note, a short line in the panel's head that goes away by itself (never a row above the discussion). */
function HeadNote({ note, onExpire }: { note: ResultNote; onExpire: () => void }) {
  const auto = useAutoDismiss(true, NOTE_AUTO_DISMISS_MS, onExpire, note);
  return (
    <span className="head-note" data-testid="action-result" data-kind={note.kind} title={note.text} role="status" {...auto}>
      <Icon name="check" size={13} />
      <span className="head-note-text">{note.text}</span>
    </span>
  );
}

/**
 * GitHub#447: the close went through, but this tab / panel holds text not sent yet, so it was not put
 * away by itself. Stays until its × (it says something the person has to act on: send or clear, then close).
 */
function HeldLine({ floating, kind, onDismiss }: { floating: boolean; kind: AutoCloseKind; onDismiss: () => void }) {
  // GitHub#633: a hand-over is kept at the moment the client accepted it — GitHub's answer is said in the notice area
  const text =
    kind === 'handBack'
      ? floating
        ? t('已开始交给 agent，但这里还有没发出的文字（回复、正在编辑的评论或标题），所以浮窗没有自动收起。发出或清空后，点「收起 ›」。')
        : t('已开始交给 agent，但这里还有没发出的文字（回复、正在编辑的评论或标题），所以这个标签页没有自动收起。发出或清空后，点标签页上的 × 关掉。')
      : kind === 'autopilot'
        ? floating
          ? t('已开始托管，但这里还有没发出的文字（回复、正在编辑的评论或标题），所以浮窗没有自动收起。发出或清空后，点「收起 ›」。')
          : t('已开始托管，但这里还有没发出的文字（回复、正在编辑的评论或标题），所以这个标签页没有自动收起。发出或清空后，点标签页上的 × 关掉。')
        : floating
          ? t('已关闭，但这里还有没发出的文字（回复、正在编辑的评论或标题），所以浮窗没有自动收起。发出或清空后，点「收起 ›」。')
          : t('已关闭，但这里还有没发出的文字（回复、正在编辑的评论或标题），所以这个标签页没有自动收起。发出或清空后，点标签页上的 × 关掉。');
  return (
    <div className="detail-held small" data-testid="auto-close-held" data-mode={floating ? 'float' : 'tab'} role="status">
      <Icon name="warn" size={13} />
      <span className="detail-held-text">{text}</span>
      <button className="banner-close" aria-label={t('关掉提示')} title={t('关掉提示')} data-testid="auto-close-held-dismiss" onClick={onDismiss}>
        <Icon name="x" size={12} />
      </button>
    </div>
  );
}

/** the notices button: the plain blue of a remark shows as the quiet check it always was */
export type NoticeTone = 'busy' | 'error' | 'warn' | 'ok';

/**
 * GitHub#260: everything the panel has to say that is not a plain success — failed changes,
 * operations and their drafts, a failed read — behind one button in the head with a count. A
 * click opens them (the same notices, the same buttons as before); a second click, a click
 * outside or Esc puts them away. The notices stay mounted while closed, so an operation's own
 * timers and records carry on; a new one never opens the list by itself.
 */
function DetailNotices({ count, tone, children }: { count: number; tone: NoticeTone; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const label = tone === 'busy' ? t('{n} 条提示，有操作正在进行（点开看）', { n: count }) : t('{n} 条提示（点开看）', { n: count });
  return (
    <span className="trouble-anchor notices-anchor" ref={box}>
      <button
        className={`icon-btn notices-btn tone-${tone}${open ? ' on' : ''}`}
        data-testid="detail-notices-toggle"
        data-count={count}
        data-tone={tone}
        data-open={open ? 'yes' : 'no'}
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={() => setOpen(!open)}
      >
        {tone === 'busy' ? <span className="spin" aria-hidden="true" /> : <Icon name={tone === 'ok' ? 'check' : 'warn'} />}
        <span className="notices-count">{count}</span>
      </button>
      {open && <NoticesLayer box={box} onClose={() => setOpen(false)} />}
      <div className="trouble-panel notices-panel" data-testid="detail-notices" role="dialog" aria-label={t('提示')} hidden={!open}>
        {children}
      </div>
    </span>
  );
}

/** While the notices are open: Esc and a click outside put them away (the same rules as the board's ⚠️). */
function NoticesLayer({ box, onClose }: { box: React.RefObject<HTMLSpanElement | null>; onClose: () => void }) {
  useLayer('picker');
  useShortcuts({ pickerClose: onClose });
  useEffect(() => {
    const out = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose();
    };
    // a click into the isolated discussion never reaches this document (another origin): the window
    // loses focus to the frame instead — that is a click outside too (PR #269 review round 1)
    const blur = () =>
      setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement) onClose();
      }, 0);
    document.addEventListener('mousedown', out);
    window.addEventListener('blur', blur);
    return () => {
      document.removeEventListener('mousedown', out);
      window.removeEventListener('blur', blur);
    };
  }, [box, onClose]);
  return null;
}

/** GitHub#260: one icon per PR state; the words show when the pointer rests on it. */
function PrToneIcon({ tone }: { tone: PrTone }) {
  return (
    <svg className={`pr-dot tone-${tone}`} viewBox="0 0 16 16" width={15} height={15} aria-hidden="true">
      {tone === 'none' ? <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.5" /> : <circle cx="8" cy="8" r="7" fill="currentColor" />}
      {tone === 'ok' && <path d="M4.6 8.3l2.2 2.2 4.6-4.8" stroke="#fff" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round" />}
      {tone === 'bad' && <path d="M5.4 5.4l5.2 5.2M10.6 5.4l-5.2 5.2" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />}
      {tone === 'warn' && <path d="M8 4.3v4.4M8 11.3v.2" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />}
      {tone === 'pending' && <path d="M4.8 8h.1M8 8h.1M11.2 8h.1" stroke="#fff" strokeWidth="2" strokeLinecap="round" />}
      {tone === 'none' && <path d="M5.3 8h5.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />}
    </svg>
  );
}

/** HH:MM of an epoch-ms time, local clock */
function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** GitHub#457: below this floating-panel width, 在标签页打开 shows its icon only */
const OPEN_TAB_WORDS_MIN = 440;

/**
 * GitHub#590: a web link clicked inside one of the detail's frames goes to the system browser.
 * The frame only pre-filters; the back end (openLink) decides what may open. Like the window's
 * other "open on the web" buttons, a browser that did not open says nothing here.
 */
function openFrameLink(url: unknown, via: 'frame' | 'preview'): void {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return;
  void Promise.resolve(api().openLink(url, via)).catch(() => undefined);
}

export function DetailPanel({
  itemKey,
  state,
  data,
  onHome,
  float = null,
  onLeftBehind,
  intent,
  draft,
  onDraft,
  onCloseStarted,
  autoCloseHeld = null,
  droppedReplies = [],
}: {
  itemKey: string;
  state: AppState;
  data: BoardData;
  /** Esc in a tab: back to the home tab (this tab stays open) */
  onHome: () => void;
  /**
   * GitHub#442: the detail floats over the board on the right (the default way to open an item, as before
   * GitHub#397): its width is dragged by the left edge, a click outside it or Esc puts it away (`onClose`) —
   * never while the reply box holds unsent text. null = the detail fills its own tab.
   * `onOpenTab` (GitHub#457): the head's 在标签页打开 — the same way in as ⌘ / Ctrl + click on the item's row,
   * so the panel's unsent text goes along into the tab.
   */
  float?: { onClose: () => void; onOpenTab?: () => void } | null;
  /** GitHub#397: what this tab held unsent when it was last in front, and where changes to it are reported */
  draft?: TabDraft | null;
  onDraft?: (d: TabDraft) => void;
  /** GitHub#250: opened from a notice above the board to do this with one of the item's operations */
  intent?: { opId: string; what: 'retry' } | null;
  /** a change made on an item the panel has since left: its result goes to the board instead */
  /** `about`: the write the note reports on (GitHub#323: the board's bar follows a failed field change) */
  onLeftBehind: (note: ResultNote, about?: WriteAction) => void;
  /**
   * GitHub#447: a close of this item (issue or PR) was started from this opening; the window puts the
   * opening away once GitHub took it (and keeps it when it holds unsent text)
   */
  onCloseStarted?: (opId: string, handOff?: HandOffStart) => void;
  /** GitHub#447: the close went through but this opening holds unsent text, so it stayed: say so (× puts the line away) */
  autoCloseHeld?: { onDismiss: () => void; kind: AutoCloseKind } | null;
  /**
   * GitHub#633: reply draft numbers that went with an accepted hand-over. A detail showing one of them (mounted
   * again from the kept draft before the client answered) empties its reply box: those words live in the operation
   */
  droppedReplies?: readonly number[];
}) {
  // GitHub#397: the controller hands over a tab's item whole when the view does not hold it, or holds an older copy than
  // the tab's own check read — that copy wins, so the badge, the buttons and the tab agree
  const item = data.tabItems?.find((i) => i.key === itemKey) ?? data.items.find((i) => i.key === itemKey) ?? null;
  // One panel instance = one opening (the board gives every opening its own
  // React key). Every late answer goes through `session` (openSession.ts):
  // after the opening ended, or once a newer call of the same kind started,
  // it may not touch this panel.
  const sessionRef = useRef<OpenSession | null>(null);
  if (!sessionRef.current) sessionRef.current = createOpenSession();
  const session = sessionRef.current;
  useEffect(() => () => session.end(), [session]);
  const [detail, setDetail] = useState<ItemDetail | null>(null);
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [opts, setOpts] = useState<RepoOptions | null>(null);
  const [busy, setBusy] = useState(false);
  /** GitHub#229: label / milestone / status / iteration changes of this opening still waiting for GitHub (nothing waits for them, but a sync round does not read the detail meanwhile) */
  const [changing, setChanging] = useState(0);
  const [note, setNote] = useState<ResultNote | null>(null);
  const [reply, setReply] = useState(draft?.reply ?? '');
  const [preview, setPreview] = useState<string | null>(null);
  /** GitHub#680: the preview's diagrams drawn so far, by theme + source (the preview shows the picture once it is here) */
  const [previewDrawn, setPreviewDrawn] = useState<ReadonlyMap<string, DrawResult>>(() => new Map());
  /** GitHub#205: the body / comment being edited (its source when the edit started), and the text so far */
  const [editing, setEditing] = useState<{ entryId: string; kind: 'body' | 'comment'; url: string; source: string; text: string } | null>(draft?.editing ?? null);
  const [editNote, setEditNote] = useState<ResultNote | null>(null);
  /** GitHub#299: the title being edited (the title shown when the edit started), and the text so far */
  const [titleEdit, setTitleEdit] = useState<{ seen: string; text: string } | null>(draft?.titleEdit ?? null);
  /**
   * GitHub#633: which draft the reply box holds — a number that moves on every change of its text (typed,
   * pasted, emptied). A hand-over knows the reply text that went with it by this number, never by the words:
   * the box emptied and the same words typed again is a new draft, kept and counted as unsent.
   */
  const replyVer = useRef<{ text: string; n: number } | null>(null);
  // mounted again from a kept draft: the same draft (its number goes with it); otherwise a new one
  if (replyVer.current === null) replyVer.current = { text: reply, n: draft?.replyVer !== undefined && draft.reply === reply ? draft.replyVer : nextReplyDraft() };
  else if (replyVer.current.text !== reply) replyVer.current = { text: reply, n: nextReplyDraft() };
  const [titleNote, setTitleNote] = useState<ResultNote | null>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const titleOpen = titleEdit !== null;
  // runs after the dialog's own effect (which focuses the dialog box): the caret goes into the field, the title selected
  useEffect(() => {
    if (titleOpen) titleInput.current?.select();
  }, [titleOpen]);
  /** GitHub#205: an image was pasted into the reply / edit box (it cannot be uploaded from here) */
  const [pasted, setPasted] = useState<{ where: 'reply' | 'edit'; copied: boolean | null } | null>(null);
  /** the method picked by hand in this opening; null = none yet */
  const [picked, setPicked] = useState<MergeMethod | null>(null);
  const [ask, setAsk] = useState<'merge' | 'close' | 'closeIssue' | 'reopenIssue' | 'autopilot' | null>(null);
  /** GitHub#434: the "等前置…" dialog is open */
  const [blockedOpen, setBlockedOpen] = useState(false);
  /** GitHub#231: "不再提示" in the 托管 dialog, unticked every time it opens */
  const [noMoreAsk, setNoMoreAsk] = useState(false);
  const [closeComment, setCloseComment] = useState('');
  const [closeReason, setCloseReason] = useState<IssueCloseReason>('completed');
  /** GitHub#250: the dialog was opened again from an operation's notice: its draft moves to the new one */
  const [retryFrom, setRetryFrom] = useState<string | null>(null);
  /** GitHub#250: the operation refused at once (nothing sent): said inside the dialog, which stays */
  const [dialogNote, setDialogNote] = useState<ResultNote | null>(null);
  /** GitHub#250: the reply box holds an operation's kept comment: sent = that draft is done */
  const [replyFromOp, setReplyFromOp] = useState<string | null>(draft?.replyFromOp ?? null);
  /** the label / milestone picker that is open (GitHub#192) */
  const [picker, setPicker] = useState<'labels' | 'milestone' | 'assignees' | null>(null);
  // GitHub#397: the unsent text is the tab's, not this mounting's — reported on every change
  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;
  /**
   * The reply text whose send is on its way. It is not "unsent text" any more: a tab left while
   * the send runs comes back with an empty box, never with the text GitHub is already taking
   * (sent twice otherwise). A send refused here puts it back: the box still holds it.
   */
  const [sendingReply, setSendingReply] = useState<string | null>(null);
  /** GitHub#442: Esc was pressed in the floating panel while the reply box held unsent text: it stayed, say why */
  const [escKept, setEscKept] = useState(false);
  useEffect(() => {
    const inFlight = sendingReply !== null && sendingReply === reply;
    onDraftRef.current?.({ reply: inFlight ? '' : reply, replyFromOp: inFlight ? null : replyFromOp, editing, titleEdit, replyVer: replyVer.current!.n });
  }, [reply, replyFromOp, editing, titleEdit, sendingReply]);
  // GitHub#633: mounted again from a kept draft before the client answered — the same draft is dropped here
  // too, by the same function as in the opening that sent it (PR #638 review round 3)
  useEffect(() => {
    for (const ver of droppedReplies) dropSentReplyHere(ver);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [droppedReplies]);
  const replyBox = useRef<HTMLTextAreaElement>(null);
  const canWrite = writesEnabled(state.sync);
  const offlineWhy = canWrite ? undefined : t('离线时不能修改');
  const repo = item?.repo ?? '';

  // GitHub#226: the board's `updatedAt` of this item when the detail on screen was read (GitHub#726:
  // the detail's own `updatedAt` when the read carried one). Set only
  // when a read lands: a read that was dropped, superseded or failed leaves it, so the next round tries again.
  // GitHub#397: the newest `updatedAt` known of the item. While a complete read carries it that is
  // the board's copy; otherwise the tab's own check may know more than a cached source does.
  const tabInfo = state.tabs.find((t) => t.key === itemKey) ?? null;
  const knownAt = !item ? null : tabInfo && !tabInfo.listed && tabInfo.item.updatedAt > item.updatedAt ? tabInfo.item.updatedAt : item.updatedAt;
  const knownRef = useRef(knownAt);
  knownRef.current = knownAt;
  const readAt = useRef<string | null>(null);
  /** an automatic re-read failed: what is on screen was last confirmed by a read at this time (epoch ms) */
  const [autoFailed, setAutoFailed] = useState<number | null>(null);
  /**
   * When GitHub last confirmed what is on screen: every read that lands moves it, also one with the
   * same content (the object on screen is kept then, so its own read time is older). A read that
   * failed or was dropped never moves it.
   */
  const confirmedAt = useRef<number | null>(null);
  /**
   * Read the detail. `quiet`: a read nobody asked for (a sync round, the re-read after a
   * failed change) — a failure keeps what is on screen and says so in small print, no error
   * banner; with nothing on screen yet it shows the banner like any read.
   */
  const load = useCallback(
    async (quiet = false) => {
      const mine = session.begin('detail');
      const seen = knownRef.current;
      setLoading(true);
      // GitHub#357: a read a person asked for starts over — the failure of the one before is not shown while it runs
      if (!quiet) setLoadError(null);
      const r = await api().loadDetail(itemKey);
      if (!mine()) return;
      setLoading(false);
      if (r.ok) {
        // GitHub#726: the version of the item the detail itself shows, when GitHub said it; this read
        // may bring the board's copy up to it, and the next round must not read the detail again for that
        readAt.current = r.detail.updatedAt ?? seen;
        confirmedAt.current = r.detail.fetchedAt;
        setFromCache(null);
        // same content: keep the object on screen, so the frame is not rendered again
        setDetail((prev) => (sameDetail(prev, r.detail) ? prev : r.detail));
        setLoadError(null);
        setAutoFailed(null);
      } else {
        const shown = detailRef.current;
        if (quiet && shown) setAutoFailed(confirmedAt.current ?? shown.fetchedAt);
        else setLoadError(r.error);
      }
    },
    [itemKey, session],
  );

  // a fresh panel per opening: show what this run read last (GitHub#229), then read
  const [fromCache, setFromCache] = useState<number | null>(null);
  useEffect(() => {
    void (async () => {
      const kept = await api().cachedDetail(itemKey);
      if (!session.current()) return;
      if (kept && !detailRef.current) {
        confirmedAt.current = kept.fetchedAt;
        setDetail(kept);
        setFromCache(kept.fetchedAt);
      }
      // with something on screen the opening read is a quiet one: a failure keeps it and says so in small print
      void load(Boolean(kept));
    })();
  }, [load, itemKey, session]);
  // GitHub#226: a sync round read a source carrying this item completely → maybe read the detail again.
  // The mark the panel opened with is not a new round (the opening read is already on its way).
  // GitHub#397: an item no complete read carries has no round of its own: every answer of the tab's own
  // check of it (the controller's, with every round) is its round — the same rule then decides, so a PR
  // whose checks are still running is read again even when its `updatedAt` did not move (code review round 2).
  const mark = freshMark(item, state.sync.sources);
  const ownMark = tabInfo?.checkedAt ?? null;
  const trigger = mark !== null ? `round:${mark}` : ownMark !== null ? `own:${ownMark}` : null;
  const lastMark = useRef(trigger);
  useEffect(() => {
    if (trigger === lastMark.current) return;
    lastMark.current = trigger;
    if (trigger === null) return;
    if (shouldAutoRefresh({ item: knownAt === null ? null : { updatedAt: knownAt }, readAt: readAt.current, detail, busy: busy || changing > 0, loading })) void load(true);
    // only a new round decides; the values are this render's
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trigger]);
  // GitHub#397: this tab is in front. An item no complete read carries is checked now (once per
  // opening), and whatever `updatedAt` the tab shows is seen: the "something new" dot is for the
  // tabs that are not in front.
  // GitHub#442: a floating panel is no tab — there is no tab to check or mark seen
  const inTab = float === null;
  useEffect(() => {
    if (inTab) void Promise.resolve(api().checkTab(itemKey)).catch(() => undefined);
  }, [itemKey, inTab]);
  const shownAt = knownAt;
  useEffect(() => {
    if (inTab && shownAt !== null) void Promise.resolve(api().seenTab(itemKey, shownAt)).catch(() => undefined);
  }, [itemKey, shownAt, inTab]);
  // GitHub#229: the refresh button and "重试" read the labels / milestones again (a failed read used to stay until the panel closed)
  const [optsRound, setOptsRound] = useState(0);
  useEffect(() => {
    if (!repo) return;
    const mine = session.begin('options');
    api()
      .repoOptions(repo, optsRound > 0)
      .then((o) => mine() && setOpts((prev) => (o.error && prev && !prev.error ? prev : o)));
  }, [repo, session, optsRound]);
  const rereadOptions = () => setOptsRound((n) => n + 1);
  // GitHub#711: who may be assigned — read once the assignee picker is first opened (most openings
  // never need it), again with the refresh button; kept apart from the label / milestone lists
  // (kept with the repository it is of: another item's repository never shows this one's list)
  const [candsOf, setCandsOf] = useState<{ repo: string; list: RepoAssignees } | null>(null);
  const cands = candsOf?.repo === repo ? candsOf.list : null;
  const wantCands = picker === 'assignees' || cands !== null;
  useEffect(() => {
    if (!repo || !wantCands) return;
    const mine = session.begin('assignees');
    api()
      .repoAssignees(repo, optsRound > 0)
      .then((o) => mine() && setCandsOf((prev) => (o.error && prev?.repo === repo && !prev.list.error ? prev : { repo, list: o })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, session, optsRound, wantCands]);
  /** The refresh button: read this item again, with its label / milestone lists (GitHub#229). */
  const refreshHere = () => {
    void load();
    rereadOptions();
    // GitHub#397: an item no complete read carries: its tab's own check too
    if (inTab) void Promise.resolve(api().checkTab(itemKey)).catch(() => undefined);
  };
  // What the merge box starts with (GitHub#175): a hand pick of this opening while the repository
  // (as last read) still allows it, else the remembered one. Derived, never stored: a detail that
  // arrives late or is re-read cannot overwrite the pick, and a fallback is never remembered.
  const allowed = detail?.pr?.mergeMethods ?? [];
  const method: MergeMethod | '' = picked && allowed.includes(picked) ? picked : pickMergeMethod(state.mergePrefs, repo, allowed);

  /**
   * `here` is false when this opening ended while the change was in flight (the
   * panel closed, went to another item, or left and came back: that is a new
   * opening with its own draft). The result then goes to the board, never into
   * whatever panel is on screen.
   */
  /**
   * GitHub#250: close / merge / autopilot / hand-back start in the background and hold nothing:
   * true = started (the dialog closes), false = refused before anything was sent (said here).
   */
  const startOp = async (action: Parameters<ReturnType<typeof api>['startOp']>[0], inDialog: boolean, started?: (id: string) => void): Promise<boolean> => {
    // GitHub#226: a read already on its way carries GitHub as it was before this change — it never lands
    session.supersede('detail');
    setLoading(false);
    const from = retryFrom ?? undefined;
    const r = await api().startOp(action, from);
    // GitHub#633: told whether or not this opening is still the one on screen — a hand-over accepted after the
    // panel went away (another tab in front, the panel moved on) must still settle the place it came from
    if (r.ok && r.id) started?.(r.id);
    if (!session.current()) return r.ok;
    if (!r.ok) {
      const n: ResultNote = { kind: 'error', text: r.error ?? t('没有发送') };
      if (inDialog) setDialogNote(n);
      else setNote(n);
      return false;
    }
    setRetryFrom(null);
    setDialogNote(null);
    setNote(null);
    if ((action.kind === 'closeIssue' || action.kind === 'closePr') && r.id) onCloseStarted?.(r.id);
    return true;
  };
  /**
   * GitHub#633: a hand-over (交给 agent / 托管) the client accepted puts this tab / panel away at once (the
   * maintainer's choice in #633: no waiting for GitHub; its result is said in the window's notice area).
   * Runs even when this opening has gone meanwhile. Whether the place holds text not sent is decided by the
   * window, on the place's kept draft as it is then (never on this detail's own view, which may be an
   * unmounted one: PR #638 review round 2); `sentVer` (the reply box's draft number that went with the
   * operation, see `nextReplyDraft`) lets it take exactly that draft out first.
   */
  const handOffStarted = (kind: 'handBack' | 'autopilot', boxSent: number | null) => (id: string) => {
    onCloseStarted?.(id, { kind, sentVer: boxSent });
  };
  /**
   * GitHub#633: the one way a reply draft that went with a hand-over leaves a detail — the opening that sent
   * it and an opening mounted again from the kept draft both call this (the window's kept draft is cleared
   * by `dropSentReply` in App.tsx, by the same number). Only that draft, by its number: text typed since
   * (even the same words) is another draft and keeps everything. Everything that hangs off the box goes
   * with it — the kept-comment link, the preview and a preview request still on its way, the pasted-image
   * line, the Esc note — or a preview of words already sent would stay with no button to put it away.
   */
  const dropSentReplyHere = (ver: number) => {
    if (!replyVer.current || replyVer.current.n !== ver) return;
    setReply('');
    setReplyFromOp(null);
    session.supersede('preview');
    setPreview(null);
    setEscKept(false);
    setPasted(null);
  };
  /**
   * GitHub#451: "交给 agent" / "托管" with text in the reply box send it first as a comment, the labels only
   * once it went out. A dialog opened again from a notice ("重新托管…") carries that operation's kept
   * comment instead, never the reply box's. Blank = labels only, as before.
   */
  const handOffComment = (): { comment: string; fromBox: boolean } => {
    const rec = retryFrom ? state.ops.find((x) => x.id === retryFrom) : undefined;
    if (rec) return { comment: opReusableDraft(rec)?.comment ?? '', fromBox: false };
    return { comment: reply.trim() ? reply : '', fromBox: true };
  };
  const handOff = async (kind: 'handBack' | 'autopilot', inDialog: boolean): Promise<boolean> => {
    const { comment, fromBox } = handOffComment();
    const withComment = comment.trim() ? { comment, ...(fromBox && replyFromOp ? { draftOf: replyFromOp } : {}) } : {};
    // GitHub#633: the reply box's draft that goes with it, by its number (the box may change during the await)
    const boxSent = fromBox && comment.trim() ? replyVer.current!.n : null;
    // GitHub#760: a closed issue (by the same read as 「重新打开 issue…」) is reopened before its labels change
    const reopen = item!.kind === 'issue' && detail?.state === 'closed' ? { reopen: true } : {};
    const ok = await startOp({ kind, key: item!.key, ...withComment, ...reopen }, inDialog, handOffStarted(kind, boxSent));
    // the text now lives in the operation (kept until it went out, or dropped by hand), like a close's comment
    if (ok && boxSent !== null) dropSentReplyHere(boxSent);
    return ok;
  };
  const runAutopilot = () => handOff('autopilot', ask === 'autopilot');
  /** the dialog of an operation again, its draft restored (GitHub#250) */
  const retryOp = (r: OpRecord) => {
    // never a comment a reply made from it may already have posted (code review round 2)
    const d = opReusableDraft(r) ?? {};
    setRetryFrom(r.id);
    setDialogNote(null);
    if (r.kind === 'closeIssue') {
      if (d.reason) setCloseReason(d.reason);
      setCloseComment(d.comment ?? '');
      setAsk('closeIssue');
    } else if (r.kind === 'reopenIssue') {
      setCloseComment(d.comment ?? '');
      setAsk('reopenIssue');
    } else if (r.kind === 'closePr') {
      setCloseComment(d.comment ?? '');
      setAsk('close');
    } else if (r.kind === 'merge') {
      if (d.method) setPicked(d.method);
      setAsk('merge');
    } else if (r.kind === 'autopilot') {
      setNoMoreAsk(false);
      setAsk('autopilot');
    } else if (r.kind === 'blocked') {
      // GitHub#434: done again from the dialog, which reads the item afresh
      setRetryFrom(null);
      setBlockedOpen(true);
    } else {
      void (async () => {
        setRetryFrom(r.id);
        // GitHub#451: the comment it did not get out goes with it again
        const res = await api().startOp({ kind: 'handBack', key: r.key, ...(d.comment?.trim() ? { comment: d.comment } : {}) }, r.id);
        if (!session.current()) return;
        setRetryFrom(null);
        setNote(res.ok ? null : { kind: 'error', text: res.error ?? t('没有发送') });
        // GitHub#633: done again from here, it puts this place away like the first one (the reply box had no part in it)
        if (res.ok && res.id) handOffStarted('handBack', null)(res.id);
      })();
    }
  };
  const run = async (action: WriteAction, okText: string): Promise<WriteResult & { here: boolean }> => {
    const label = item ? `${item.repo}#${item.number}` : itemKey;
    const mine = session.begin('write');
    // GitHub#226: a read already on its way carries GitHub as it was before this change — it never
    // lands; the read after the change does (both ways it ends, so the panel never stays behind)
    session.supersede('detail');
    setLoading(false);
    setBusy(true);
    const r = await api().act(action);
    if (!mine()) {
      onLeftBehind(noteOf(r, t('{item}：{done}', { item: label, done: okText })), action);
      return { ...r, here: false };
    }
    setBusy(false);
    setNote(noteOf(r, okText));
    // refused or failed: read again too, so the panel shows what GitHub holds now (the change's own banner says what went wrong)
    void load(!r.ok);
    return { ...r, here: true };
  };

  /**
   * GitHub#229: a label / milestone / status / iteration change. It shows at once (the board
   * data carries it, marked), nothing else in the panel waits for it; the outcome comes in a
   * note when GitHub answered. A change made here and answered after the panel moved on
   * goes to the board like any other.
   */
  const change = async (action: WriteAction, okText: string): Promise<WriteResult> => {
    const label = item ? `${item.repo}#${item.number}` : itemKey;
    // GitHub#226: a detail read already on its way carries GitHub as it was before this change — it never lands
    session.supersede('detail');
    setLoading(false);
    setChanging((n) => n + 1);
    let r: WriteResult;
    try {
      r = await api().act(action);
    } finally {
      setChanging((n) => n - 1);
    }
    // GitHub#488: a recorded change says nothing here (the field and the notice area do)
    const said = resultNote(r, okText);
    if (!session.current()) {
      if (said) onLeftBehind(resultNote(r, t('{item}：{done}', { item: label, done: okText }))!, action);
      return r;
    }
    if (said) setNote(said);
    // read again either way, so the panel shows what GitHub holds now
    void load(!r.ok);
    return r;
  };
  const marks = item?.edits ?? [];
  const markFor = (field: EditMark['field'], extra: { label?: string; projectKey?: string } = {}) =>
    marks.find((m) => m.field === field && (extra.label === undefined || m.label === extra.label) && (extra.projectKey === undefined || m.projectKey === extra.projectKey)) ?? null;
  // GitHub#711: assignee changes on their way — added ones are already in the list (shown faded), removed ones are not
  const onTheWay = (m: EditMark) => m.status === 'saving' || m.status === 'verifying' || m.status === 'observing';
  const assigneeMark = (login: string) => marks.find((m) => m.field === 'assignee' && onTheWay(m) && m.login !== undefined && sameLogin(m.login, login)) ?? null;
  const removingAssignees = marks.filter((m) => m.field === 'assignee' && onTheWay(m) && m.login !== undefined && !(item?.assignees ?? []).some((a) => sameLogin(a, m.login!)));
  const assigneeSaving = marks.find((m) => m.field === 'assignee' && onTheWay(m)) ?? null;

  // which entries are unfolded: the newest only, until the user asks for all / none (GitHub#155)
  const [unfold, setUnfoldRule] = useState<Unfold>('latest');
  const isDark = useDarkMode();
  // GitHub#680: the reply preview's diagrams, drawn for the theme on screen; each answer redraws the preview with it.
  // Asked once per preview shown (or theme): an answer kept here is reused unless it is "failed" (the helper did
  // not start or answer), which the next preview asks again — never in a loop, the answers are not a dependency
  useEffect(() => {
    if (preview === null) return;
    let gone = false;
    const asked: string[] = [];
    for (const src of diagramSources(preview)) {
      const key = `${isDark ? 'd' : 'l'}\n${src}`;
      if (!drawAgain(previewDrawn.get(key))) continue;
      asked.push(key);
      void drawDiagram(src, isDark).then((r) => {
        if (!gone) setPreviewDrawn((m) => (drawAgain(m.get(key)) ? new Map(m).set(key, r) : m));
      });
    }
    // a "failed" kept from an earlier preview shows as "drawing" again while it is asked again
    if (asked.some((k) => previewDrawn.has(k)))
      setPreviewDrawn((m) => {
        const n = new Map(m);
        for (const k of asked) if (drawAgain(n.get(k))) n.delete(k);
        return n;
      });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, isDark]);
  // what the frame last reported (unfolded entries, scroll): a re-render puts it back (GitHub#193)
  const viewRef = useRef<FrameView | null>(null);
  const setUnfold = (u: Unfold) => {
    viewRef.current = null;
    setUnfoldRule(u);
    // GitHub#793: what the frame reported is dropped on purpose — draw anew, never keep the drawing on screen
    setRedraw((n) => n + 1);
  };
  // bumped to render the frame again although it reads the same (a failed image, 「全部展开 / 全部收起」)
  const [redraw, setRedraw] = useState(0);
  // GitHub#949: bumped to tell the frame again how its boxes stand (a click on a box that was not sent)
  const [resync, setResync] = useState(0);
  const renderSeq = useRef(0);
  /**
   * GitHub#358: the box click still on its way. From the click until the re-read after it ended, that
   * box shows what was asked for in grey and no box takes a click; a refused / failed write takes it
   * back at once. `written`: GitHub answered yes — only the re-read is still awaited.
   */
  const [pendingTick, setPendingTick] = useState<{ entryId: string; index: number; checked: boolean; written: boolean; /** GitHub#489: its send record */ send?: string } | null>(null);
  // the re-read ended (landed or failed) and no other change is in flight: the frame shows what GitHub holds
  // again — decided while rendering, so the read that lands is shown once, not grey first and then again
  const tickOver = Boolean(pendingTick?.written) && !loading && !busy;
  const waitingTick = tickOver ? null : pendingTick;
  useEffect(() => {
    if (tickOver) setPendingTick(null);
  }, [tickOver]);
  const canTick = canWrite && !busy && !waitingTick;
  /** GitHub#653: "引用回复" works exactly while the reply box takes text (the same condition as the box) */
  const canQuote = canWrite && !busy;
  // GitHub#381: the "wrap long lines" switch of the code blocks. The frame flips itself at the click and
  // reports it; kept in a ref (not state) so the report does not draw the frame again — the next drawing,
  // whatever causes it, carries the switch. Remembered with the other view settings.
  const wrapRef = useRef(state.view.codeWrap);
  const setWrap = (on: boolean) => {
    wrapRef.current = on;
    void Promise.resolve(api().setView({ codeWrap: on })).catch(() => undefined);
  };
  // the frame's own words are in the window's language: a switch draws it again
  const lang = getLang();
  /**
   * GitHub#793: the drawing on screen. A change outside the frame (a label, the milestone…) gives a new
   * detail, but the discussion reads the same: the frame is not loaded again — a reload would drop what the
   * person is doing in it (a selection, a click on its way). Compared as drawn then: with the view and the
   * wrap switch it was drawn with — what the frame reported since (unfolded entries, scroll, wrap) it already
   * shows by itself. `redraw` always draws anew: asked for by a failed image's "reload" and by
   * 「全部展开 / 全部收起」, which drops what the frame reported.
   *
   * GitHub#949: how the boxes and the "edit" buttons stand is left out of the comparison (`blank`) — when
   * nothing else changed the frame is told (`boxes` below) and changes them in place, so ticking a choice
   * keeps the place the person is reading, the folds they opened and the images already loaded.
   */
  const shown = useRef<{ doc: string; blank: string; render: string; redraw: number; view: FrameView | null; wrap: boolean } | null>(null);
  const frame = useMemo(() => {
    if (!detail) return { doc: '', render: '' };
    const draw = (render: string, view: FrameView | null, wrap: boolean, blank = false) =>
      timelineDocument(detail, isDark, unfold, { render, canTick, view, pending: waitingTick, wrap, web: state.githubWeb, offline: !canWrite, canQuote, blank });
    const was = shown.current;
    if (was && was.redraw === redraw && draw(was.render, was.view, was.wrap, true) === was.blank) return { doc: was.doc, render: was.render };
    const render = `r${++renderSeq.current}`;
    const view = viewRef.current;
    const wrap = wrapRef.current;
    const doc = draw(render, view, wrap);
    shown.current = { doc, blank: draw(render, view, wrap, true), render, redraw, view, wrap };
    return { doc, render };
    // canTick / waitingTick are not in the list on purpose: they only decide how the boxes stand (`boxes`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, unfold, isDark, canWrite, canQuote, redraw, lang]);
  const doc = frame.doc;
  const boxes = useMemo(
    () => (detail ? JSON.stringify(frameBoxes(detail, canTick, waitingTick)) : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [detail, canTick, waitingTick?.entryId, waitingTick?.index, waitingTick?.checked],
  );
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  /** GitHub#590: the reply preview's frame — the only other frame whose messages are taken (a web link only) */
  const previewRef = useRef<HTMLIFrameElement | null>(null);
  /** the rendering whose script reported in: the frame's script ran (tests wait on it) */
  const [readyRender, setReadyRender] = useState('');

  /** A box was ticked in the frame. Sent only when everything the window knows says it may be. */
  const tick = async (entryId: unknown, index: unknown, checked: unknown) => {
    const e = detail?.timeline.find((x) => x.id === entryId && (x.kind === 'body' || x.kind === 'comment'));
    const tasks = e?.tasks;
    const count = e ? renderedTaskBoxes(e.bodyHtml).length : 0;
    if (!item || !e || !tasks?.clickable || typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= count || typeof checked !== 'boolean' || !canWrite || busy || waitingTick) {
      setResync((n) => n + 1);
      return;
    }
    setPendingTick({ entryId: e.id, index, checked, written: false });
    // GitHub#489: the controller sends it; the box stays grey until it is answered and read again (the effect below)
    const s = await api().startSend({ kind: 'toggleTask', key: item.key, entryId: e.id, index, checked, seenSource: tasks.source });
    if (!session.current()) return;
    if (!s.ok || !s.id) {
      // refused before anything went out: the box goes back to what is on screen at once
      setPendingTick(null);
      setResync((n) => n + 1);
      setNote({ kind: 'error', text: s.error ?? t('没有修改') });
      return;
    }
    const id = s.id;
    setPendingTick((p) => (p && p.entryId === e.id && p.index === index ? { ...p, send: id } : p));
  };
  // GitHub#489: the box's send got its answer. Written: the grey stays until the re-read after it has ended
  // (`tickOver`); refused / not sure: the box goes back to what is on screen at once, and the detail is read
  // again (the effect on `sendSig`), so it ends up showing what GitHub holds now
  const tickSend = pendingTick?.send ? state.sends.find((r) => r.id === pendingTick.send) : undefined;
  const tickAnswer = pendingTick?.send && !pendingTick.written ? (tickSend ? tickSend.state : 'ok') : null;
  useEffect(() => {
    if (!tickAnswer || tickAnswer === 'sending') return;
    if (tickAnswer === 'ok') setPendingTick((p) => (p ? { ...p, written: true } : p));
    else {
      setPendingTick(null);
      setResync((n) => n + 1);
    }
  }, [tickAnswer]);
  // What the listener below reads: the latest values of this render, set before the frame can load.
  /** GitHub#205: "edit" was clicked in the frame. Opened only for an entry GitHub said this account may change. */
  const edit = (entryId: unknown) => {
    const e = detail?.timeline.find((x) => x.id === entryId && (x.kind === 'body' || x.kind === 'comment'));
    if (!e || e.editSource === undefined || !canWrite || busy || editing) return;
    // GitHub#489: its last change is on its way or not sure: a second one could be overwritten by a late answer
    const held = state.sends.find((r) => sendHolds(r) && sendSlot(r.action) === `entry:${e.id}`);
    if (held) return void setNote({ kind: 'error', text: t('这一条上一次的修改还没有结果（或还不确定有没有保存上），先看窗口上方的提示') });
    setEditNote(null);
    setEditing({ entryId: e.id, kind: e.kind as 'body' | 'comment', url: e.url, source: e.editSource, text: e.editSource });
  };
  /**
   * GitHub#395: the frame asks for a release attachment image (`id` = its number in that rendering).
   * The controller fetches it with the sign-in (or answers from memory / "rate limited until …");
   * the answer goes back to the frame that asked — a frame rendered again meanwhile asks by itself.
   */
  const image = (render: string, id: unknown, src: unknown) => {
    if (typeof id !== 'string' || typeof src !== 'string' || !parseReleaseImage(src, state.githubWeb)) return;
    void api()
      .loadImage(src)
      .then((r) => {
        const now = live.current;
        if (now.render !== render) return;
        const answer = r.ok
          ? { cavil: 'image', render, id, ok: true, data: r.dataUrl }
          : { cavil: 'image', render, id, ok: false, state: r.kind === 'limited' ? 'limited' : 'failed', why: imageFailureText(r), ...(r.kind === 'limited' ? { until: r.until } : {}) };
        frameRef.current?.contentWindow?.postMessage(answer, '*');
      })
      .catch(() => undefined);
  };
  /**
   * GitHub#680: the frame asks for a mermaid diagram (`id` = its number in that rendering, `src` = its source).
   * It is drawn in the helper frame for this theme (or answered from memory); the answer goes back to the frame
   * that asked — a frame rendered again meanwhile (another theme too) asks by itself.
   */
  const diagram = (render: string, id: unknown, src: unknown) => {
    if (typeof id !== 'string' || typeof src !== 'string') return;
    void drawDiagram(src, isDark).then((r) => {
      if (live.current.render !== render) return;
      const answer = r.ok ? { cavil: 'diagram', render, id, ok: true, data: r.data } : { cavil: 'diagram', render, id, ok: false, why: r.why };
      frameRef.current?.contentWindow?.postMessage(answer, '*');
    });
  };
  /** GitHub#395: "reload" on an image that did not load: read the discussion again (fresh addresses) and draw the frame again */
  const reread = () => {
    if (!canWrite) return;
    void load(false).then(() => setRedraw((n) => n + 1));
  };
  /**
   * The one way the reply box gets new text from the person (GitHub#653: typing, and a quote put in by
   * "引用回复" or R): a preview shown or still on its way is for the old text — it is dropped, so a late
   * answer cannot cover the box again.
   */
  const changeReply = (text: string) => {
    setReply(text);
    if (!text.trim()) {
      setEscKept(false);
      // emptied: what is sent next is not that operation's kept comment any more
      setReplyFromOp(null);
    }
    session.supersede('preview');
    setPreview(null);
  };
  /**
   * GitHub#653: a quote into the reply box — the words selected in the discussion, or (none selected) the
   * entry's markdown source without what a reader never sees. Only while the box takes text, like R.
   */
  const quoteCaret = useRef(false);
  const quoteIn = (text: string) => {
    if (!item || !canWrite || busy || !hasWords(text)) return;
    changeReply(withQuote(reply, quoteText(text)));
    quoteCaret.current = true;
  };
  const quoteEntry = (entryId: unknown, selected: unknown) => {
    if (typeof selected === 'string' && hasWords(selected)) return quoteIn(selectionMarkdown(selected));
    const e = detail?.timeline.find((x) => x.id === entryId);
    if (e?.quoteSource !== undefined) quoteIn(e.quoteSource);
  };
  // after a quote: the box has the keyboard, the cursor after the quote, the end in view
  useLayoutEffect(() => {
    if (!quoteCaret.current) return;
    quoteCaret.current = false;
    const box = replyBox.current;
    if (!box) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    box.scrollTop = box.scrollHeight;
  }, [reply]);
  const live = useRef({ tick, edit, setWrap, image, diagram, reread, quoteEntry, render: frame.render, ids: [] as string[] });
  live.current = { tick, edit, setWrap, image, diagram, reread, quoteEntry, render: frame.render, ids: detail?.timeline.map((x) => x.id) ?? [] };
  // One listener for the panel's whole life, in place before the first frame loads (a layout effect
  // runs right after the frame is inserted, before its document can run): a frame that loads fast
  // must not report before anyone listens.
  useLayoutEffect(() => {
    const on = (ev: MessageEvent) => {
      const f = frameRef.current;
      // only the frame on screen, only its current rendering: anything else is dropped
      if (!f || ev.source !== f.contentWindow) return;
      const m = ev.data as { q?: unknown; n?: unknown; quote?: unknown; text?: unknown; cavil?: unknown; render?: unknown; view?: unknown; entry?: unknown; index?: unknown; checked?: unknown; key?: unknown; mod?: unknown; shift?: unknown; alt?: unknown; code?: unknown; meta?: unknown; ctrl?: unknown; on?: unknown; id?: unknown; src?: unknown; url?: unknown } | null;
      const now = live.current;
      if (!m || typeof m !== 'object' || m.render !== now.render) return;
      const v = m.view as { open?: unknown; scroll?: unknown; folds?: unknown; at?: unknown } | undefined;
      if (v && Array.isArray(v.open) && typeof v.scroll === 'number') {
        const at = v.at as { entry?: unknown; top?: unknown } | null | undefined;
        viewRef.current = {
          known: now.ids,
          open: v.open.filter((x): x is string => typeof x === 'string'),
          scroll: v.scroll,
          folds: Object.fromEntries(Object.entries(v.folds && typeof v.folds === 'object' ? v.folds : {}).filter((x): x is [string, string] => typeof x[1] === 'string')),
          at: at && typeof at.entry === 'string' && typeof at.top === 'number' ? { entry: at.entry, top: at.top } : null,
        };
      }
      if (m.cavil === 'ready') setReadyRender(now.render);
      else if (m.cavil === 'task') void now.tick(m.entry, m.index, m.checked);
      else if (m.cavil === 'edit') now.edit(m.entry);
      else if (m.cavil === 'wrap' && typeof m.on === 'boolean') now.setWrap(m.on);
      else if (m.cavil === 'image') now.image(now.render, m.id, m.src);
      else if (m.cavil === 'diagram') now.diagram(now.render, m.id, m.src);
      else if (m.cavil === 'reread') now.reread();
      // GitHub#322 / #433: the frame passes on a few keys (R, and the ⌘⇧ keys of the three buttons); the window's
      // own rules decide, and only those shortcuts may act (frameKey)
      else if (m.cavil === 'key') {
        // GitHub#653: the words selected with it, for the "reply" key alone (taken by it, dropped right after)
        setFrameQuote(m.quote);
        frameKey(m.key, m.mod ?? false, m.shift ?? false, m.code ?? '', m.meta, m.ctrl, m.alt ?? false);
        setFrameQuote(undefined);
      }
      // GitHub#653: "引用回复" on an entry, with the words selected in it (or none)
      else if (m.cavil === 'quote') now.quoteEntry(m.entry, m.text);
      // GitHub#502: find on the page — the frame's count for a query, and a plain Esc while find is open
      else if (m.cavil === 'found') findFrameFound(findHost.current, m.q, m.n);
      else if (m.cavil === 'findEsc') frameFindEscape();
      // GitHub#590: a web link clicked in the discussion — the back end decides whether it opens
      else if (m.cavil === 'link') openFrameLink(m.url, 'frame');
    };
    window.addEventListener('message', on);
    // GitHub#590: the reply preview may say one thing only — a web link was clicked in it
    const onPreview = (ev: MessageEvent) => {
      const f = previewRef.current;
      if (!f || ev.source !== f.contentWindow) return;
      const m = ev.data as { cavil?: unknown; url?: unknown } | null;
      if (m && typeof m === 'object' && m.cavil === 'link') openFrameLink(m.url, 'preview');
    };
    window.addEventListener('message', onPreview);
    return () => {
      window.removeEventListener('message', on);
      window.removeEventListener('message', onPreview);
    };
  }, []);
  // GitHub#502: this panel's discussion frame takes part in find on the page (findInPage.ts); what is sent is
  // always for the rendering on screen, and it is told where find stands each time a rendering is ready
  const findHost = useRef<FrameHost>({
    el: () => frameRef.current,
    post: (f) => frameRef.current?.contentWindow?.postMessage({ cavil: 'find', render: live.current.render, open: f.open, q: f.q, cur: f.cur, scroll: f.scroll }, '*'),
  });
  useEffect(() => addFindFrame(findHost.current), []);
  useEffect(() => {
    if (readyRender === frame.render) findFrameReady(findHost.current);
  }, [readyRender, frame.render]);
  // GitHub#949: how the boxes stand — said once a drawing is ready (a change may have come while it loaded), and at every change
  useEffect(() => {
    if (readyRender !== frame.render || !boxes) return;
    frameRef.current?.contentWindow?.postMessage({ cavil: 'boxes', render: frame.render, ...JSON.parse(boxes) }, '*');
  }, [readyRender, frame.render, boxes, resync]);
  // GitHub#487: the frame forwards the keys in effect on this machine — sent once it is ready, and again when they change;
  // GitHub#834: and the zoom keys, where the window takes them (keyboard.ts `frameKey` zooms with them)
  const fwdKeys = JSON.stringify([...frameForward(), ...(state.capabilities?.zoomKeys ? ZOOM_FRAME_KEYS : [])]);
  useEffect(() => {
    if (readyRender !== frame.render) return;
    frameRef.current?.contentWindow?.postMessage({ cavil: 'keys', render: frame.render, fwd: JSON.parse(fwdKeys) }, '*');
  }, [readyRender, frame.render, fwdKeys]);
  // GitHub#777: the narrow layout — the detail covers the window, 「‹」 goes back, the less used reply buttons sit in 「更多」
  const narrow = useNarrow();
  // GitHub#260: the labels / milestone / board fields can be folded away; remembered on this machine.
  // GitHub#800: on a phone they start folded each time — one summary line, a tap unfolds them — and that
  // choice is not remembered (it would fold them in the wide layout too)
  const [fieldsPref, setFieldsPref] = useState(state.view.detailFields);
  const [phoneFields, setPhoneFields] = useState(false);
  const fieldsShown = narrow ? phoneFields : fieldsPref;
  const showFields = (v: boolean) => {
    if (narrow) return setPhoneFields(v);
    setFieldsPref(v);
    void Promise.resolve(api().setView({ detailFields: v })).catch(() => undefined);
  };
  // GitHub#872: in the wide layout the labels and the iterations sit in the head, which never folds. They share the
  // head's first line while everything fits there at its natural width; otherwise they take a line of their own
  // under it (whole, never clipped) and the head's buttons keep the first line. Judged from natural widths only,
  // so the choice does not feed back into what it measures.
  const headRef = useRef<HTMLDivElement>(null);
  const [headFieldsOwn, setHeadFieldsOwn] = useState(false);
  useLayoutEffect(() => {
    const head = headRef.current;
    if (!head || narrow) return;
    const px = (v: string) => parseFloat(v) || 0;
    const natural = (el: Element) => {
      const kids = [...el.children].filter((k) => getComputedStyle(k).position !== 'absolute') as HTMLElement[];
      const gap = px(getComputedStyle(el).columnGap);
      return kids.reduce((sum, k) => sum + Math.max(k.scrollWidth, k.getBoundingClientRect().width), 0) + gap * Math.max(0, kids.length - 1);
    };
    const measure = () => {
      const info = head.querySelector(':scope > .head-info');
      const fields = head.querySelector(':scope > .head-fields');
      const actions = head.querySelector(':scope > .head-actions');
      if (!info || !fields || !actions) return;
      const cs = getComputedStyle(head);
      const room = head.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
      const need = natural(info) + natural(fields) + actions.getBoundingClientRect().width + 2 * px(cs.columnGap);
      setHeadFieldsOwn(need > room + 0.5);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(head);
    for (const el of head.querySelectorAll(':scope > .head-info, :scope > .head-info > *, :scope > .head-fields > *, :scope > .head-actions')) ro.observe(el);
    return () => ro.disconnect();
  });
  // ---- keyboard (GitHub#192): each key presses a button, behind that button's own enabled condition ----
  const sendBlocked = !item || !canWrite || busy || !reply.trim();
  const previewBlocked = !item || !canWrite || !reply.trim();
  /** the label / milestone controls: the same condition as their buttons */
  const pickBlocked = !item || !canWrite || !opts;
  /** GitHub#711: the assignee button (its candidates load inside the picker, so it does not wait for them) */
  const assignBlocked = !item || !canWrite;
  const send = async () => {
    if (!item) return;
    const cleared = () => {
      setReplyFromOp(null);
      setReply('');
      setPreview(null);
      setEscKept(false);
      setPasted(null);
    };
    if (!replyFromOp) {
      // GitHub#489: the controller sends it; the box is empty at once and the panel is free (closed, switched,
      // another item — the result is said in the window's notice area). Only a refusal before it was recorded
      // (nothing sent) is said here, and the text stays in the box.
      const text = reply;
      const s = await api().startSend({ kind: 'comment', key: item.key, body: text });
      if (!s.ok) return void setNote({ kind: 'error', text: s.error ?? t('没有发送') });
      setNote(null);
      cleared();
      return;
    }
    // GitHub#250: a reply carrying an operation's kept comment says so — the controller finishes that draft, wherever this panel is by then
    setSendingReply(reply);
    const r = await run({ kind: 'comment', key: item.key, body: reply, draftOf: replyFromOp }, t('评论已发出'));
    if (r.here) setSendingReply(null);
    if (r.ok && r.here) cleared();
  };
  const togglePreview = async () => {
    if (!item) return;
    if (preview !== null) return setPreview(null);
    const mine = session.begin('preview');
    const r = await api().previewMarkdown(item.repo, reply);
    if (!mine()) return;
    setPreview(r.ok ? (r.html ?? '') : `<p>${escapeHtml(r.error ?? t('预览失败'))}</p>`);
  };
  /** R and a click on the reply card's free space (GitHub#322): the reply box, when it can take text */
  const focusReply = () => {
    if (!item || !canWrite || busy) return;
    replyBox.current?.focus();
  };
  /** a click on the reply card that hit nothing of its own (no button, list, link, field…) and selected no text */
  const replyCardClick = (e: React.MouseEvent) => {
    const t = e.target as Element | null;
    if (!t || typeof t.closest !== 'function') return;
    // only inside the card: the panel around it is focusable too
    const own = t.closest(CARD_OWN_CLICK);
    if (own && e.currentTarget.contains(own)) return;
    const sel = window.getSelection?.();
    if (sel && !sel.isCollapsed && sel.toString()) return;
    focusReply();
  };
  // GitHub#322: the box grows with its text up to 40% of the panel as it is now, then scrolls. The height
  // is worked out again whenever the text, the item or the panel's size changes (a smaller window, a
  // narrower panel that wraps more). Only a real drag of the box's own corner — a press on the box whose
  // release leaves it at another height — is kept, as the least it shrinks back to.
  // GitHub#804: the reply card stays at the bottom over the discussion (`.detail > .reply`, GitHub#800), so it
  // also grows only into the room the discussion can give up while keeping its least height (`.timeline`
  // min-height in styles.css, read from there); the limit is never below REPLY_GROW_PX (a phone with its
  // keyboard up has no room to spare, and the text must still show) — when even that does not fit, the
  // panel scrolls and the discussion comes out from under the card.
  const replyAuto = useRef<{ set: number; dragged: number }>({ set: 0, dragged: 0 });
  const fitReply = () => {
    const el = replyBox.current;
    if (!el) return;
    const a = replyAuto.current;
    const panel = panelRef.current;
    const px = (v: string) => parseFloat(v) || 0;
    const least = px(getComputedStyle(el).minHeight);
    let max = Math.max(REPLY_GROW_PX, Math.round((panel?.clientHeight ?? 0) * 0.4));
    const tl = panel?.querySelector<HTMLElement>(':scope > .timeline');
    const card = el.closest<HTMLElement>('.reply');
    if (panel && tl && card && panel.contains(card)) {
      // measured with the box at its least height: where the discussion starts, where the panel's visible
      // content ends, and what the card holds besides the box
      el.style.height = `${least}px`;
      const ps = getComputedStyle(panel);
      const cs = getComputedStyle(card);
      const top = tl.getBoundingClientRect().top + panel.scrollTop;
      const bottom =
        panel.getBoundingClientRect().top + panel.clientTop + panel.scrollTop + panel.clientHeight - px(ps.paddingBottom);
      const room =
        bottom - top - px(getComputedStyle(tl).minHeight) - px(cs.marginTop) - px(cs.marginBottom) - (card.offsetHeight - el.offsetHeight);
      max = Math.max(REPLY_GROW_PX, Math.min(max, Math.floor(room)));
    }
    el.style.height = 'auto';
    const want = Math.min(Math.max(el.scrollHeight, a.dragged, least), Math.max(max, a.dragged));
    el.style.height = `${want}px`;
    a.set = el.offsetHeight;
  };
  // GitHub#898: the key caps on the buttons under the box go when a button would move to a second line with them
  // (the keys still work and stay in the tooltips). Asked of the row itself, not of a width: what it needs
  // depends on the words (language, "评论并…"), the keys chosen and ⌘⇧X against Ctrl+Shift+X (900 to 1420 px).
  const buttonRow = useRef<HTMLDivElement>(null);
  const fitCaps = () => {
    const row = buttonRow.current;
    if (!row) return;
    row.classList.remove('no-caps');
    const tops = Array.from(row.querySelectorAll('button'), (b) => b.getBoundingClientRect().top);
    if (tops.length && Math.max(...tops) - Math.min(...tops) > 4) row.classList.add('no-caps');
  };
  // every render may change a button's words; before the box is fitted, whose room depends on this row's height
  useLayoutEffect(fitCaps);
  const fitRef = useRef(fitReply);
  fitRef.current = () => {
    fitCaps();
    fitReply();
  };
  useLayoutEffect(fitReply, [reply, item?.key]);
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => fitRef.current());
    // GitHub#804: the room also changes when something in the panel changes height while the panel keeps its size —
    // the fields folded / unfolded, a title that wraps, a notice, the PR line, the preview, the buttons wrapping. Watch
    // every part of the panel but the discussion (it only takes what is left) and the reply card (it follows the box),
    // and every part of the card but the box itself; watch again when parts come and go.
    const mo = new MutationObserver(() => watch());
    const watch = () => {
      ro.disconnect();
      ro.observe(panel);
      for (const c of Array.from(panel.children)) {
        if (c.classList.contains('timeline')) continue;
        if (!c.classList.contains('reply')) {
          ro.observe(c);
          continue;
        }
        for (const p of Array.from(c.children)) if (p.tagName !== 'TEXTAREA') ro.observe(p);
        mo.observe(c, { childList: true });
      }
    };
    mo.observe(panel, { childList: true });
    watch();
    return () => {
      mo.disconnect();
      ro.disconnect();
    };
  }, []);
  const replyPress = () => {
    const done = () => {
      window.removeEventListener('mouseup', done, true);
      const el = replyBox.current;
      const a = replyAuto.current;
      if (!el || Math.abs(el.offsetHeight - a.set) <= 1) return;
      a.dragged = el.offsetHeight;
      a.set = el.offsetHeight;
    };
    window.addEventListener('mouseup', done, true);
  };
  /**
   * GitHub#413: the three buttons next to "发送" (关闭 issue / 交给 agent / 托管), set further down
   * once the item is known: each is the button's own handler when that button is showing and can be
   * pressed, else undefined — so a key never does what the button would not.
   */
  const quickKeys = useRef<Partial<Record<'closeIssue' | 'handBack' | 'autopilot' | 'blocked', () => void>>>({});
  // GitHub#442: ⌘R in a detail tab reads this item again — the refresh button's own action (the home tab, and
  // the floating panel over it, keep the board's "sync now"). Mounted after the window's handler, so it wins.
  useShortcuts(float ? {} : { sync: refreshHere });
  useShortcuts({
    closeIssue: () => quickKeys.current.closeIssue?.(),
    handBack: () => quickKeys.current.handBack?.(),
    autopilot: () => quickKeys.current.autopilot?.(),
    blocked: () => quickKeys.current.blocked?.(),
    // folded fields come back first: the picker opens next to them (GitHub#260)
    labels: () => {
      if (pickBlocked) return;
      // GitHub#872: in the wide layout the labels are in the head, which never folds
      if (narrow && !fieldsShown) showFields(true);
      setPicker('labels');
    },
    milestone: () => {
      if (pickBlocked) return;
      if (!fieldsShown) showFields(true);
      setPicker('milestone');
    },
    assignees: () => {
      if (assignBlocked) return;
      setPicker('assignees');
    },
    // GitHub#653: R with words selected in the discussion quotes them (the frame sends them with the key)
    reply: () => {
      const q = takeFrameQuote();
      if (q !== null) quoteIn(selectionMarkdown(q));
      else focusReply();
    },
    // GitHub#397: Esc goes back to the home tab; this tab stays open and keeps its unsent text, so a
    // key never drops a draft. (Dialogs and pickers are layers: their Esc never gets here. Neither does
    // a key pressed inside the isolated discussion frame — PR #171, the maintainer chose to keep it
    // isolated; its one script reports ticked boxes and the view (GitHub#193) and a bare R (GitHub#322),
    // never any other key.)
    // GitHub#442: the floating panel's Esc puts it away — never while the reply box holds unsent text
    hide: () => {
      if (!float) return onHome();
      if (reply.trim()) {
        setEscKept(true);
        return;
      }
      float.onClose();
    },
    send: () => {
      if (!sendBlocked) void send();
    },
    preview: () => {
      if (!previewBlocked) void togglePreview();
    },
    leaveReply: () => replyBox.current?.blur(),
  });

  const panelRef = useRef<HTMLElement | null>(null);
  // GitHub#442 (as GitHub#191 before #397): a click outside the floating panel puts it away (the rule is
  // outsideClick.ts): not on a card or a row title (those switch items), not on the tab bar or an item's
  // menu, not while a dialog was open, not with a reply typed.
  const draftRef = useRef(reply);
  draftRef.current = reply;
  const closeRef = useRef(float?.onClose ?? null);
  closeRef.current = float?.onClose ?? null;
  const floating = float !== null;
  const [moreOpen, setMoreOpen] = useState(false);
  // GitHub#913: a phone's merge area is one line (states + the merge button) until tapped; like its fields, not remembered
  const [prUnfolded, setPrUnfolded] = useState(false);
  useEffect(() => {
    if (!floating) return;
    let press: Press | null = null;
    let release: Release | null = null;
    const down = (e: PointerEvent) => {
      press = pressAt(e, panelRef.current);
      release = null;
    };
    // where the button really went up: the click's own target is the common ancestor of press and release
    const up = (e: PointerEvent) => {
      release = releaseAt(e, panelRef.current);
    };
    const click = (e: MouseEvent) => {
      const p = press;
      const r = releaseOfClick(e, release);
      press = null;
      release = null;
      if (hidesPanel(p, r, draftRef.current)) closeRef.current?.();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('click', click, true);
    };
  }, [floating]);
  // GitHub#582: whatever moves where the titles behind the panel start makes it measure them again
  const v = state.view;
  const layoutKey = `${v.layout}|${v.mode}|${v.swimlanes}|${v.prsUnderIssues}|${v.table.columns.join(',')}|${JSON.stringify(v.table.widths)}|${v.table.sliceByRepo}|${v.table.hierarchy}|${data?.items.length ?? 0}`;
  const { width, dragging, startDrag, resetWidth } = usePanelWidth(v.panelWidth, layoutKey);
  // the board leaves this much room to scroll past the floating panel (BoardView's spacer)
  useEffect(() => {
    if (floating) document.documentElement.style.setProperty('--detail-space', `${width}px`);
  }, [width, floating]);
  // ---- GitHub#250: this item's operations ----
  const myOps = state.ops.filter((r) => r.key === itemKey);
  const lock = opLockOf(state.ops, itemKey);
  const lockWhy = lock ? t('上一次操作还没结清：{op}', { op: opText(lock) }) : undefined;
  // an operation got an answer or settled: read the detail again, so the panel shows what GitHub holds now
  const opSig = myOps.map((r) => `${r.id}:${r.steps.map((x) => x.state).join(',')}:${r.readAt ?? ''}`).join('|');
  const seenSig = useRef(opSig);
  useEffect(() => {
    if (opSig === seenSig.current) return;
    seenSig.current = opSig;
    void load(true);
  }, [opSig, load]);
  // ---- GitHub#489: this item's replies / edits / ticked boxes, sent by the controller ----
  const mySends = state.sends.filter((r) => r.key === itemKey);
  // one of them got an answer or was proven: read the detail again, so the panel shows what GitHub holds now.
  // A record that changed state or is gone counts (a quiet one — a box, a title — that went through is
  // forgotten at once); one that only started does not
  const sendSig = mySends.map((r) => `${r.id}:${r.state}`).join('|');
  const seenSendSig = useRef(sendSig);
  useEffect(() => {
    const before = seenSendSig.current;
    if (sendSig === before) return;
    seenSendSig.current = sendSig;
    const now = new Set(sendSig.split('|'));
    if (before && before.split('|').some((x) => !now.has(x))) void load(true);
  }, [sendSig, load]);
  // refused for sure (nothing changed on GitHub): its text goes back into this item's edit box — the reply
  // box at once, a body / comment / title by opening its editor again (only while no editor is open, and
  // once the discussion is read: the editor needs the entry). Taken once per record (`taken`), whichever
  // panel shows the item first; the controller then says 「原文已放回…」 and offers no second send.
  const taken = useRef(new Set<string>());
  const takeSig = mySends
    .filter(sendTakeable)
    .map((r) => r.id)
    .join('|');
  useEffect(() => {
    for (const r of mySends) {
      if (!sendTakeable(r) || taken.current.has(r.id)) continue;
      const a = r.action;
      // PR #510 review round 2: the box's latest text when it was changed there before a restart
      const text = sendTakeText(r) ?? '';
      if (a.kind === 'comment') {
        // several refusals that went into one box come back as that one box: not twice
        setReply((cur) => (cur.includes(text) ? cur : cur.trim() ? `${cur}\n\n${text}` : text));
      } else if (a.kind === 'editTitle') {
        if (editing || titleEdit) continue;
        setTitleNote(null);
        setTitleEdit({ seen: a.seenTitle, text });
        titleFrom.current = r.id;
      } else if (a.kind === 'editEntry') {
        const e = detail?.timeline.find((x) => x.id === a.entryId && (x.kind === 'body' || x.kind === 'comment'));
        if (editing || titleEdit || !e) continue;
        setEditNote(null);
        setEditing({ entryId: a.entryId, kind: e.kind as 'body' | 'comment', url: e.url, source: a.seenSource, text });
        editFrom.current = r.id;
      } else continue;
      taken.current.add(r.id);
      void api().sendReturned(r.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takeSig, detail, editing === null, titleEdit === null]);
  // PR #510 review rounds 1–2: until it is sent again, a taken-back text is kept by its record — as the box holds
  // it now (the box is not on disk: a restart gives back the latest text). The record lets it go only when the
  // box is emptied or the editor it reopened is cancelled; sending it again is seen by the controller itself
  // (the newer send takes the old record over).
  const editFrom = useRef<string | null>(null);
  const titleFrom = useRef<string | null>(null);
  const lastReply = useRef(reply);
  useEffect(() => {
    if (reply === lastReply.current) return;
    lastReply.current = reply;
    for (const r of mySends) {
      if (r.state !== 'refused' || !r.returned || r.dropped || r.action.kind !== 'comment') continue;
      if (!reply.trim()) void api().sendDropped(r.id);
      else void api().sendDraft(r.id, reply);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reply]);
  useEffect(() => {
    if (editFrom.current && editing) void api().sendDraft(editFrom.current, editing.text);
  }, [editing?.text]);
  useEffect(() => {
    if (titleFrom.current && titleEdit) void api().sendDraft(titleFrom.current, titleEdit.text);
  }, [titleEdit?.text]);
  const dropFrom = (ref: { current: string | null }) => {
    if (ref.current) void api().sendDropped(ref.current);
    ref.current = null;
  };
  // opened from a notice above the board (GitHub#250): do what was asked there, once
  const intentDone = useRef(false);
  useEffect(() => {
    if (intentDone.current || !intent || !item) return;
    const r = state.ops.find((x) => x.id === intent.opId);
    intentDone.current = true;
    if (!r) return;
    // GitHub#490: the one thing a notice still opens an item for is a "等前置…" to register again
    if (intent.what === 'retry') retryOp(r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent, item]);
  const openAsk = (k: 'merge' | 'close' | 'closeIssue' | 'reopenIssue' | 'autopilot') => {
    setRetryFrom(null);
    setDialogNote(null);
    setAsk(k);
  };
  const cancelAsk = () => {
    setAsk(null);
    setRetryFrom(null);
    setDialogNote(null);
  };

  const shell = (key: string | undefined, children: React.ReactNode) =>
    // tabIndex: a click on the panel's own blank space takes the keyboard back from the discussion frame,
    // whose keys never reach this window (another origin; its own script forwards no keys) — Esc works again after it
    floating ? (
      <aside
        ref={panelRef}
        className={`detail floating${dragging ? ' resizing' : ''}`}
        data-testid="detail"
        data-mode="float"
        data-key={key}
        style={{ width }}
        data-width={width}
        tabIndex={-1}
      >
        <div className="detail-resize" data-testid="detail-resize" title={t('拖动改宽度，双击恢复默认')} onPointerDown={startDrag} onDoubleClick={resetWidth} />
        {children}
      </aside>
    ) : (
      <section ref={panelRef} className="detail" data-testid="detail" data-mode="tab" data-key={key} tabIndex={-1}>
        {children}
      </section>
    );
  const hideButton = float && (
    <button className="ghost" onClick={float.onClose} data-testid="detail-close" title={hideTitle()}>
      {hideLabel()}
    </button>
  );

  quickKeys.current = {};
  if (!item) {
    return shell(
      undefined,
      <>
        <div className="detail-head">
          {narrow && (
            <button className="icon-btn narrow-back" data-testid="narrow-back" aria-label={t('返回')} title={t('返回')} onClick={() => (float ? float.onClose() : onHome())}>
              <Icon name="chevron-left" />
            </button>
          )}
          <span className="muted" data-testid="detail-gone">
            {floating ? t('这一条已不在当前视图里') : t('这一条现在读不到（来源里没有它，单独读取也还没有结果）。下一轮同步会再读；也可以关掉这个标签页。')}
          </span>
          {hideButton && <div className="spacer" />}
          {hideButton}
        </div>
      </>,
    );
  }

  const metaOf = (k: string) => data.projects.find((p) => p.key === k);
  // GitHub#299: the title as this opening last read it from GitHub, else the board's copy (which may
  // be a round behind — e.g. right after a title change was refused because someone else changed it)
  const shownTitle = detail && fromCache === null ? detail.title : item.title;
  const titleSending = mySends.find((r) => r.state === 'sending' && r.action.kind === 'editTitle') ?? null;
  /** GitHub#489: the title keeps another change from going out while its last one is on its way or not sure */
  const titleHeld = mySends.some((r) => sendHolds(r) && sendSlot(r.action) === `title:${itemKey}`);
  const pr = detail?.pr ?? null;
  const prOpen = item.kind === 'pr' && detail?.state === 'open';
  // only once the detail read says it is open: the board's copy may be a round behind
  const issueOpen = item.kind === 'issue' && detail?.state === 'open';
  // GitHub#753: the same read says closed — the same place offers to reopen it (never for a PR)
  const issueClosed = item.kind === 'issue' && detail?.state === 'closed';
  // GitHub#205: a conflict is said loudly, and the merge button is off (GitHub refuses the merge anyway)
  const conflict = Boolean(pr && prOpen && (pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY'));
  const conflictWhy = t('有冲突，GitHub 不能合并：先在分支上解决冲突（或在网页上点「Resolve conflicts」）');
  // the buttons need the detail read (labels can be changed on a closed item too: it may be waiting for a decision)
  const detailRead = Boolean(detail);
  // GitHub#569: the names of this item's repository (its own where a rename gave it one)
  const hb = handBackFor(state, item.repo);
  // GitHub#413: one condition per button, read by the button and by its key alike
  const opBlocked = !canWrite || busy || Boolean(lock);
  const pressCloseIssue = () => openAsk('closeIssue');
  const pressReopenIssue = () => openAsk('reopenIssue');
  const pressHandBack = () => void handOff('handBack', false);
  // GitHub#451: the reply box's text goes out first — the buttons and the 托管 dialog say so
  const boxComment = reply.trim() ? reply : '';
  // GitHub#722: with nothing to send, a new hand-over sends this (the controller decides by the same rule)
  // GitHub#832: plus the options ticked in the current proposal, from the same detail the controller holds
  const ticks = detail ? pickHandoffTicks(detail.timeline, state.phase === 'ready' ? state.viewer : null) : null;
  const autoComment = shownHandOffComment(handOffCommentFor('', false, ticks));
  const dialogGiven = ask === 'autopilot' ? handOffComment().comment : '';
  const dialogComment = ask === 'autopilot' ? shownHandOffComment(handOffCommentFor(dialogGiven, Boolean(retryFrom), retryFrom ? null : ticks)) : '';
  const dialogAuto = Boolean(dialogComment) && !dialogGiven.trim();
  // the hand-back label names (the settings' / GitHub's) in the autopilot dialog's sentences
  const labelCodes = {
    autopilot: (
      <code>
        <Verbatim from="github">{hb.autopilot}</Verbatim>
      </code>
    ),
    agent: (
      <code>
        <Verbatim from="github">{hb.agent}</Verbatim>
      </code>
    ),
    human: (
      <code>
        <Verbatim from="github">{hb.human}</Verbatim>
      </code>
    ),
  };
  const pressAutopilot = () => {
    // GitHub#231: "不再提示" was ticked once — no dialog, the same write as its "确认托管"
    if (!state.autopilotConfirm) return void runAutopilot();
    setNoMoreAsk(false);
    openAsk('autopilot');
  };
  // GitHub#434: "等前置…" — only when a waiting label is set; greyed (with why) when the item is in another flow
  const itemBlocked = blockedLabelsFor(state, item.repo);
  const blockedLabel = itemBlocked.blocked;
  const itemOpen = detail ? detail.state === 'open' : item.state === 'open';
  const blockedEntry = entryState(detail?.labels.map((l) => l.name) ?? item.labels.map((l) => l.name), hb, itemBlocked);
  const blockedWhy = !itemOpen ? t('这一条已经关闭') : blockedEntry.kind === 'other' ? t('挂着「{label}」：这一条还在别的流程里，daemon 这时不会处理等前置。等它回到「{human}」后再登记', { label: blockedEntry.label, human: hb.human }) : null;
  // the label names inside blockedWhy are GitHub's (and the settings')
  const blockedWhyParts = blockedEntry.kind === 'other' ? [blockedEntry.label, hb.human] : [];
  const pressBlocked = () => setBlockedOpen(true);
  // GitHub#569: while this repository's flow labels are being renamed, no button writes one
  const renaming = renameLockOf(state.renameJobs, item.repo);
  const renameWhy = renaming ? renameLockText(renaming) : undefined;
  const labelBlocked = opBlocked || Boolean(renaming);
  quickKeys.current = {
    blocked: detailRead && blockedLabel && !labelBlocked && !blockedWhy ? pressBlocked : undefined,
    closeIssue: issueOpen && !opBlocked ? pressCloseIssue : undefined,
    handBack: detailRead && !labelBlocked ? pressHandBack : undefined,
    autopilot: detailRead && hb.autopilot && !labelBlocked ? pressAutopilot : undefined,
  };
    const msTitles = [...new Set((opts?.milestones ?? []).map((m) => m.title))];

  // GitHub#260: what goes behind the notices button in the head (see DetailNotices). GitHub#488: the
  // results the controller holds (this item's operations, its changes not saved) are said in the window's
  // notice area alone — here only what is this panel's own: a failed read, a note of a write made here,
  // and the way back to a kept draft of an operation whose notice was put away
  const draftOps = myOps.filter((r) => r.dismissed && opDraftLeft(r));
  const noteIn = note !== null && note.kind !== 'ok';
  const loadErrIn = Boolean(loadError && detail);
  const noticeCount = draftOps.length + (noteIn ? 1 : 0) + (loadErrIn ? 1 : 0);
  // GitHub#357: the button follows the same facts as the notices behind it
  const noticeTone: NoticeTone = loadErrIn || note?.kind === 'error' ? 'error' : note?.kind === 'warn' || draftOps.length > 0 ? 'warn' : 'ok';

  // GitHub#913: on a phone an open PR's merge area folds to one line, so the discussion keeps the room. Its states are
  // then the button that unfolds it (no tab stop of their own inside a button); the merge button stays in reach.
  const prFold = narrow && prOpen;
  const prIcons =
    pr &&
    prStatusIcons(pr).map((x) => (
      <span key={x.key} className="pr-icon" data-testid="pr-icon" data-key={x.key} data-tone={x.tone} title={x.text} tabIndex={prFold ? undefined : 0}>
        <PrToneIcon tone={x.tone} />
        <span className="pr-icon-name" aria-hidden="true">
          {x.name}
        </span>
        <span className="sr-only">{x.text}</span>
      </span>
    ));
  const mergeBtn = pr && (
    <button
      className={conflict ? 'danger' : 'primary'}
      data-testid="merge"
      data-conflict={conflict ? 'yes' : 'no'}
      disabled={!canWrite || busy || !method || conflict || Boolean(lock)}
      title={offlineWhy ?? lockWhy ?? (conflict ? conflictWhy : undefined)}
      onClick={() => openAsk('merge')}
    >
      {!conflict ? t('合并…') : prFold && !prUnfolded ? t('有冲突') : t('有冲突，不能合并')}
    </button>
  );

  // GitHub#777: the reply row's less used buttons — in a row of their own in the wide layout, in the sheet of the head's 「⋯」 in the narrow one
  const closeIssueBtn = issueOpen && (
    <button
      className="danger"
      data-testid="close-issue"
      disabled={opBlocked}
      title={offlineWhy ?? lockWhy ?? t('在 GitHub 上关闭这个 issue（先选原因，{key}）', { key: keyText('closeIssue') })}
      onClick={pressCloseIssue}
    >
      {t('关闭 issue…')}
      <kbd>{keyText('closeIssue')}</kbd>
    </button>
  );
  const reopenIssueBtn = issueClosed && (
    <button
      data-testid="reopen-issue"
      disabled={opBlocked}
      title={offlineWhy ?? lockWhy ?? t('在 GitHub 上重新打开这个 issue（先确认，可附一句评论；标签不动）')}
      onClick={pressReopenIssue}
    >
      {t('重新打开 issue…')}
    </button>
  );
  // GitHub#433: every button with a key carries it itself, the same way
  const previewBtn = (
    <button data-testid="reply-preview-toggle" disabled={previewBlocked} title={t('预览（{key}）', { key: keyText('preview') })} onClick={() => void togglePreview()}>
      {preview !== null ? t('继续编辑') : t('预览')}
      <kbd>{keyText('preview')}</kbd>
    </button>
  );
  // GitHub#913: over the discussion in the wide layout, in 「更多」 on a phone
  const unfoldBtn = detail && detail.timeline.length > 1 && (
    <button className={narrow ? undefined : 'link'} data-testid="unfold-toggle" data-unfold={unfold} onClick={() => setUnfold(unfold === 'all' ? 'none' : 'all')}>
      {unfold === 'all' ? t('全部收起') : t('全部展开')}
    </button>
  );
  const blockedBtn = blockedLabel && (
    <button
      data-testid="blocked-open"
      disabled={labelBlocked || Boolean(blockedWhy)}
      title={offlineWhy ?? lockWhy ?? renameWhy ?? blockedWhy ?? t('选这一条要等的 issue / PR，登记后挂上「{label}」；前置全部完成后 daemon 自动翻回「{agent}」（{key}）', { label: blockedLabel, agent: hb.agent, key: keyText('blocked') })}
      {...verbatimParts('github', offlineWhy || lockWhy || renameWhy ? [] : blockedWhy ? blockedWhyParts : [blockedLabel, hb.agent])}
      onClick={pressBlocked}
    >
      {t('等前置…')}
      <kbd>{keyText('blocked')}</kbd>
    </button>
  );

  // GitHub#872: the labels and the iterations — in the head in the wide layout (never folded), in the fields on a
  // phone. One rendering for both places, so the two cannot drift apart.
  const labelControls = (
    <>
      {item.labels.map((l) => {
        const m = markFor('label', { label: l.name });
        const pend = m && (m.status === 'saving' || m.status === 'verifying' || m.status === 'observing') ? m : null;
        return (
          <span
            key={l.name}
            className={`label${pend ? ' pending' : ''}`}
            style={labelStyle(l.color, isDark)}
            data-testid="detail-label"
            data-label={l.name}
            data-edit={pend?.status ?? ''}
            title={pend ? tKey(EDIT_WORDS[pend.status]) : undefined}
          >
            {pend?.status === 'saving' && <span className="spin" aria-hidden="true" />}
            <Verbatim from="github">{l.name}</Verbatim>
            <button
              className="label-x"
              data-testid="label-remove"
              data-label={l.name}
              title={offlineWhy ?? t('去掉「{label}」', { label: l.name })}
              {...verbatimParts('github', [l.name])}
              disabled={!canWrite}
              onClick={() => void change({ kind: 'removeLabel', key: item.key, label: l.name }, t('已去掉标签「{label}」', { label: l.name }))}
            >
              <Icon name="x" size={10} />
            </button>
          </span>
        );
      })}
      {marks
        .filter((m) => m.field === 'label' && m.label && !item.labels.some((l) => l.name === m.label) && (m.status === 'saving' || m.status === 'verifying' || m.status === 'observing'))
        .map((m) => (
          <span key={m.id} className="label pending removing" style={labelStyle(m.color ?? '', isDark)} data-testid="detail-label-removing" data-label={m.label} data-edit={m.status} title={t('正在去掉 · {status}', { status: tKey(EDIT_WORDS[m.status]) })}>
            <Verbatim from="github">{m.label}</Verbatim>
          </span>
        ))}
      {marks.some((m) => m.field === 'label' && (m.status === 'saving' || m.status === 'verifying' || m.status === 'observing')) && (
        <span className="saving" data-testid="edit-status" data-field="label">
          {tKey(EDIT_WORDS[marks.find((m) => m.field === 'label' && (m.status === 'saving' || m.status === 'verifying' || m.status === 'observing'))!.status])}
        </span>
      )}
      <span className="picker-anchor">
        <button
          className={`label-plus${narrow ? ' words' : ' compact'}`}
          data-testid="label-add"
          disabled={pickBlocked}
          aria-label={narrow ? undefined : opts ? t('加标签') : t('读取标签…')}
          title={offlineWhy ?? (opts?.error ? opts.error : t('候选来自 {repo} 的标签（{key}）', { repo: item.repo, key: keyText('labels') }))}
          {...saidParts(opts?.errorSaid, [item.repo])}
          onClick={() => setPicker(picker === 'labels' ? null : 'labels')}
        >
          {narrow ? (opts ? t('+ 加标签') : t('读取标签…')) : opts ? '+' : <span className="spin" aria-hidden="true" />}
          {narrow && <kbd>{keyText('labels')}</kbd>}
        </button>
        {picker === 'labels' && opts && (
          <LabelPicker
            title={t('设置标签')}
            hint={<Verbatim from="github">{item.repo}</Verbatim>}
            testid="label-picker"
            pinned={pinnedLabels(hb)}
            disabled={!canWrite}
            items={[
              ...opts.labels.map((l) => ({ name: l.name, color: l.color, checked: item.labels.some((x) => x.name === l.name) })),
              ...item.labels.filter((l) => !opts.labels.some((x) => x.name === l.name)).map((l) => ({ name: l.name, color: l.color, checked: true })),
            ]}
            onToggle={(l) =>
              void (l.checked
                ? change({ kind: 'removeLabel', key: item.key, label: l.name }, t('已去掉标签「{label}」', { label: l.name }))
                : change({ kind: 'addLabel', key: item.key, label: l.name, ...(l.color ? { color: l.color } : {}) }, t('已加上标签「{label}」', { label: l.name })))
            }
            onClose={() => setPicker(null)}
          />
        )}
      </span>
    </>
  );
  /** one board's iteration picker (null when that board has no iteration field) */
  const iterationControl = (m: (typeof item.projects)[number]) => {
    const p = metaOf(m.projectKey);
    if (!p || !p.hasIterationField) return null;
    const ro = !p.viewerCanUpdate;
    const why = offlineWhy ?? (ro ? t('你在看板「{project}」上没有修改权限（GitHub 说这个账号不能改它），迭代和状态只能看', { project: p.title }) : undefined);
    // in the head the picker's face shows the name alone (room is short there) — the list it opens names each
    // iteration with its start date, as in the fields; the board and the chosen one's dates are said on hover
    const said = m.iteration
      ? t('看板「{project}」的迭代：{title}（{start} 起）', { project: p.title, title: m.iteration.title, start: m.iteration.startDate })
      : t('看板「{project}」的迭代', { project: p.title });
    const select = (
      <select
        className={narrow ? undefined : 'head-iteration-select'}
        data-testid="iteration-select"
        data-project={m.projectKey}
        value={m.iteration?.id ?? ''}
        disabled={!canWrite || ro}
        title={why ?? (narrow ? undefined : said)}
        {...verbatimParts('github', why ? [ro ? p.title : null] : narrow ? [] : [p.title, m.iteration?.title ?? null])}
        onChange={(e) =>
          void change(
            { kind: 'setIteration', key: item.key, projectKey: p.key, iterationId: e.target.value || null },
            t('看板「{project}」的迭代已改', { project: p.title }),
          )
        }
      >
        <option value="">{t('（无迭代）')}</option>
        <IterationOptions iterations={p.iterations} chosen={m.iteration} today={localToday(Date.now())} label={(i) => t('{title}（{start} 起）', { title: i.title, start: i.startDate })} />
      </select>
    );
    return (
      <Fragment key={m.projectKey}>
        {narrow ? (
          select
        ) : (
          // the face: the chosen name over the native picker (laid over it, invisible), which opens the full list
          <span className={`head-iteration${!canWrite || ro ? ' disabled' : ''}`} data-testid="head-iteration" data-project={m.projectKey}>
            <span className="head-iteration-text" data-testid="head-iteration-text" aria-hidden="true">
              {m.iteration ? <Verbatim from="github">{m.iteration.title}</Verbatim> : t('无迭代')}
            </span>
            <Icon name="chevron" size={10} />
            {select}
          </span>
        )}
        <EditStatus mark={markFor('iteration', { projectKey: p.key })} field="iteration" />
      </Fragment>
    );
  };

  return shell(
    item.key,
    <>
      <div ref={headRef} className={`detail-head${narrow ? '' : headFieldsOwn ? ' fields-own-line' : ' fields-inline'}`}>
        {narrow && (
          <button className="icon-btn narrow-back" data-testid="narrow-back" aria-label={t('返回')} title={t('返回')} onClick={() => (float ? float.onClose() : onHome())}>
            <Icon name="chevron-left" />
          </button>
        )}
        {/* a detail shown from this run's memory (GitHub#229) is older than the board: the board's draft mark wins until it is read again */}
        <span className="head-info">
        <KindBadge kind={item.kind} state={item.state} reason={item.stateReason} isDraft={detail?.pr && fromCache === null ? detail.pr.isDraft : (item.isDraft ?? detail?.pr?.isDraft ?? null)} />
        <ItemRef className="ref" repo={item.repo} number={item.number} icon />
        {/* GitHub#229: author and assignees moved up from the field rows, to keep the head short */}
        <span className="head-people" data-testid="detail-people">
          <span className="sep">·</span>
          <Person login={item.author} size={16} bot={item.authorBot} />
          {item.assignees.length > 0 && <span className="muted small">{t('负责人')}</span>}
          {(item.assignees.length > 0 || removingAssignees.length > 0) && (
            <span className="people" data-testid="detail-assignees" title={t('负责人 {who}', { who: item.assignees.join(t('、')) })} {...verbatimParts('github', item.assignees)}>
              {item.assignees.map((a) => {
                const m = assigneeMark(a);
                return (
                  <span key={a} className={m ? 'pending' : undefined} data-testid="detail-assignee" data-login={a} data-edit={m?.status} title={m ? t('正在设为负责人 · {status}', { status: tKey(EDIT_WORDS[m.status]) }) : undefined}>
                    <Person login={a} size={16} />
                  </span>
                );
              })}
              {removingAssignees.map((m) => (
                <span key={m.id} className="pending removing" data-testid="detail-assignee-removing" data-login={m.login} data-edit={m.status} title={t('正在去掉 · {status}', { status: tKey(EDIT_WORDS[m.status]) })}>
                  <Person login={m.login ?? null} size={16} />
                </span>
              ))}
            </span>
          )}
        </span>
        {/* GitHub#711: outside the people (which shrink and hide what overflows): the button always shows whole */}
        <span className="head-assign">
            {assigneeSaving && (
              <span className="saving" data-testid="edit-status" data-field="assignee">
                {tKey(EDIT_WORDS[assigneeSaving.status])}
              </span>
            )}
            <button
              className="label-plus words assignee-edit"
              data-testid="assignee-edit"
              disabled={assignBlocked}
              title={offlineWhy ?? t('候选是 {repo} 可指派的账号；一次加上或去掉一个（{key}）', { repo: item.repo, key: keyText('assignees') })}
              {...verbatimParts('github', [item.repo])}
              onClick={() => setPicker(picker === 'assignees' ? null : 'assignees')}
            >
              {item.assignees.length > 0 ? t('改负责人') : t('+ 指派')}
              <kbd>{keyText('assignees')}</kbd>
            </button>
        </span>
        {note?.kind === 'ok' && <HeadNote note={note} onExpire={() => setNote(null)} />}
        </span>
        {!narrow && (
          <span className="head-fields labels" data-testid="head-fields">
            {labelControls}
            {item.projects.map(iterationControl)}
          </span>
        )}
        {picker === 'assignees' && (
          <div className="head-picker">
            <AssigneePicker
              item={item}
              candidates={cands}
              viewer={state.phase === 'ready' ? state.viewer : null}
              testid="assignee-picker"
              disabled={!canWrite}
              act={(action, done) => void change(action, done)}
              onClose={() => setPicker(null)}
            />
          </div>
        )}
        {/* GitHub#260: the buttons stay together; on a narrow panel they move to a line of their own instead of running off the edge */}
        <span className="head-actions">
        {/* GitHub#457: in the floating panel, the way into a tab of this app sits next to the way out to the
            browser — a button with words for the one, the GitHub mark for the other (GitHub#505: same plain style) */}
        {/* GitHub#800: in the narrow layout these three are in 「更多」 (the 「⋯」 at the end of this line), so the head keeps to one line */}
        {narrow ? null : float?.onOpenTab ? (
          <>
            {/* on a narrow panel the words go (the icon and the tooltip stay), so the buttons keep to one line inside it */}
            <button
              className={`open-tab-btn${width < OPEN_TAB_WORDS_MIN ? ' icon-only' : ''}`}
              onClick={float.onOpenTab}
              data-testid="detail-open-tab"
              aria-label={t('在标签页打开')}
              title={t('在本应用的新标签页里打开（{mod} + 单击同效）', { mod: isMac() ? '⌘' : 'Ctrl' })}
            >
              <Icon name="open-tab" />
              {width >= OPEN_TAB_WORDS_MIN && t('在标签页打开')}
            </button>
            <button
              className="icon-btn"
              onClick={() => api().openExternal(item.url)}
              data-testid="detail-open-web"
              aria-label={t('在浏览器里打开 GitHub 网页')}
              title={t('在浏览器里打开 GitHub 网页')}
            >
              <Icon name="github" />
            </button>
          </>
        ) : (
          <button className="icon-btn" onClick={() => api().openExternal(item.url)} data-testid="detail-open-web" aria-label={t('在网页打开')} title={t('在网页打开')}>
            <Icon name="ext" />
          </button>
        )}
        {!narrow && (
        <button
          className={`icon-btn fields-btn${fieldsShown ? ' on' : ''}`}
          data-testid="fields-toggle"
          data-shown={fieldsShown ? 'yes' : 'no'}
          aria-pressed={fieldsShown}
          aria-label={fieldsShown ? t('收起里程碑、看板状态') : t('显示里程碑、看板状态')}
          title={fieldsShown ? t('收起里程碑、看板状态（标签、迭代在顶部，不收起）') : t('显示里程碑、看板状态')}
          onClick={() => showFields(!fieldsShown)}
        >
          <Icon name="sliders" />
        </button>
        )}
        {noticeCount > 0 && (
          <DetailNotices count={noticeCount} tone={noticeTone}>
            {note && note.kind !== 'ok' && <ResultBanner note={note} testid="action-result" />}
            {loadError && detail && (
              <div className="banner error" data-testid="detail-error">
                <Icon name="warn" />
                <span className="banner-text">{loadError}</span>
              </div>
            )}
            {draftOps.map((r) => (
              <div key={r.id} className="detail-stale small op-draft-line">
                <button className="link" data-testid="op-draft-line" onClick={() => void api().opDismiss(r.id, false)}>
                  {opDraftLeft(r)?.comment !== undefined ? t('有一条没发出的附带评论，点这里找回') : t('有一次没完成的操作的草稿，点这里找回')}
                </button>
              </div>
            ))}
          </DetailNotices>
        )}
        {/* clickable while reading too (GitHub#217): a newer read supersedes the one in flight */}
        {!narrow && (
        <button
          className={`icon-btn${loading ? ' spinning' : ''}`}
          onClick={refreshHere}
          data-testid="detail-refresh"
          data-loading={loading ? 'yes' : 'no'}
          aria-label={loading ? t('读取中…（点一下重新读取）') : t('刷新这一条')}
          title={loading ? t('读取中…（点一下：重新读取）') : t('刷新这一条（连同标签 / 里程碑列表）')}
        >
          <Icon name="refresh" />
        </button>
        )}
        {/* GitHub#913: the last thing in the head, so it is at the window's top right whatever is before it */}
        {narrow && (
          <button className="icon-btn" data-testid="detail-more" aria-expanded={moreOpen} aria-label={t('更多')} title={t('更多')} onClick={() => setMoreOpen(true)}>
            <Icon name="more" />
          </button>
        )}
        {hideButton}
        </span>
      </div>
      <div className="detail-title-row">
        {/* GitHub#489: a title on its way shows at once, marked, until GitHub answered */}
        <h3 className="detail-title" data-testid="detail-title" data-saving={titleSending ? 'yes' : 'no'}>
          <Verbatim from={titleSending?.action.kind === 'editTitle' ? 'user' : 'github'}>{titleSending?.action.kind === 'editTitle' ? titleSending.action.title.trim() : shownTitle}</Verbatim>
          {titleSending && (
            <span className="saving" data-testid="title-saving">
              <span className="spin" aria-hidden="true" />
              {tKey(EDIT_WORDS.saving)}
            </span>
          )}
        </h3>
        {/* GitHub#299: only where GitHub said this account may change the item */}
        {detail?.canEdit === true && (
          <button
            className="icon-btn"
            data-testid="detail-edit-title"
            aria-label={t('编辑标题')}
            title={canWrite && !busy && !editing && !titleHeld ? t('编辑标题') : (offlineWhy ?? t('有修改在途（或上一次还不确定有没有保存上）时不能编辑'))}
            disabled={!canWrite || busy || !!editing || titleHeld}
            onClick={() => {
              setTitleNote(null);
              setTitleEdit({ seen: shownTitle, text: shownTitle });
            }}
          >
            <Icon name="pencil" />
          </button>
        )}
      </div>
      {autoCloseHeld && <HeldLine floating={floating} kind={autoCloseHeld.kind} onDismiss={autoCloseHeld.onDismiss} />}
      {fromCache !== null && !loadError && autoFailed === null && (
        <div className="detail-stale muted" data-testid="detail-cached" role="status">
          {loading ? t('显示 {time} 读到的内容 · 正在更新…', { time: clock(fromCache) }) : t('显示 {time} 读到的内容', { time: clock(fromCache) })}
        </div>
      )}
      {/* nothing read yet: the failure takes the discussion's place, in the open */}
      {loadError && !detail && (
        <div className="banner error" data-testid="detail-error">
          <Icon name="warn" />
          <span className="banner-text">{loadError}</span>
        </div>
      )}
      {autoFailed !== null && !loadError && (
        <div className="detail-stale muted" data-testid="detail-stale" role="status">
          {t('自动更新失败，显示的是 {time} 的内容', { time: clock(autoFailed) })}
        </div>
      )}

      {narrow && !fieldsShown && (
        // GitHub#800: a phone's folded fields — what they hold, in one line; a tap unfolds them
        <button className="fields-summary" data-testid="fields-summary" aria-expanded={false} aria-label={t('显示标签、里程碑、看板字段')} onClick={() => showFields(true)}>
          {item.labels.map((l) => (
            <span key={l.name} className="label" style={labelStyle(l.color, isDark)} data-testid="summary-label">
              <Verbatim from="github">{l.name}</Verbatim>
            </span>
          ))}
          <span className="fields-summary-text">
            {[
              item.milestone ? <Verbatim key="ms" from="github">{item.milestone.title}</Verbatim> : t('无里程碑'),
              ...item.projects.flatMap((m) => {
                const p = metaOf(m.projectKey);
                if (!p) return [];
                return [
                  ...(p.hasIterationField ? [m.iteration ? <Verbatim key={`i:${m.projectKey}`} from="github">{m.iteration.title}</Verbatim> : t('无迭代')] : []),
                  ...(p.statusFieldId && m.status ? [<Verbatim key={`s:${m.projectKey}`} from="github">{m.status}</Verbatim>] : []),
                ];
              }),
            ].map((x, i) => (
              <Fragment key={i}>
                {i > 0 && ' · '}
                {x}
              </Fragment>
            ))}
          </span>
          <Icon name="chevron" />
        </button>
      )}
      {fieldsShown && (
      <section className={`detail-fields${narrow ? '' : ' status-only'}`} data-testid="detail-fields">
        {narrow && (
          <div className="field-row">
            <span className="field-name">{t('标签')}</span>
            <div className="labels">{labelControls}</div>
          </div>
        )}
        <div className="field-row">
          <span className="field-name">{t('里程碑')}</span>
          <select
            data-testid="milestone-select"
            value={item.milestone?.title ?? ''}
            disabled={pickBlocked}
            title={offlineWhy ?? t('{repo} 的里程碑；客户端不新建里程碑（{key}）', { repo: item.repo, key: keyText('milestone') })}
            {...verbatimParts('github', [item.repo])}
            onChange={(e) =>
              void change({ kind: 'setMilestone', key: item.key, title: e.target.value || null }, e.target.value ? t('里程碑改成「{title}」', { title: e.target.value }) : t('已去掉里程碑'))
            }
          >
            <option value="">{t('（无）')}</option>
            {item.milestone && !msTitles.includes(item.milestone.title) && (
              <option value={item.milestone.title} data-verbatim="github">
                {item.milestone.title}
              </option>
            )}
            {msTitles.map((title) => (
              <option key={title} value={title} data-verbatim="github">
                {title}
              </option>
            ))}
          </select>
          <span className="picker-anchor">
            <kbd>{keyText('milestone')}</kbd>
            {picker === 'milestone' && opts && (
              <LabelPicker
                title={t('设置里程碑')}
                hint={tNode('{repo}；再选一次当前的就是去掉', { repo: <Verbatim from="github">{item.repo}</Verbatim> })}
                testid="milestone-picker"
                disabled={!canWrite}
                items={[
                  ...(item.milestone && !msTitles.includes(item.milestone.title) ? [item.milestone.title] : []),
                  ...msTitles,
                ].map((title) => ({ name: title, checked: item.milestone?.title === title }))}
                onToggle={(m) => {
                  setPicker(null);
                  void change({ kind: 'setMilestone', key: item.key, title: m.checked ? null : m.name }, m.checked ? t('已去掉里程碑') : t('里程碑改成「{title}」', { title: m.name }));
                }}
                onClose={() => setPicker(null)}
              />
            )}
          </span>
          <EditStatus mark={markFor('milestone')} field="milestone" />
          {opts?.error && (
            <>
              <span className="small err" data-testid="options-error" title={opts.error} {...saidParts(opts.errorSaid)}>
                <Icon name="warn" size={12} /> {t('没读到标签 / 里程碑列表')}
              </span>
              <button className="link small" data-testid="options-retry" onClick={rereadOptions}>
                {t('重试')}
              </button>
            </>
          )}
        </div>
        {item.projects.map((m) => {
          const p = metaOf(m.projectKey);
          if (!p) return null;
          // GitHub#872: in the wide layout the iteration is in the head; a board with no status field has nothing left here
          if (!narrow && !p.statusFieldId) return null;
          const ro = !p.viewerCanUpdate;
          const why = offlineWhy ?? (ro ? t('你在看板「{project}」上没有修改权限（GitHub 说这个账号不能改它），迭代和状态只能看', { project: p.title }) : undefined);
          const whyParts = verbatimParts('github', [ro ? p.title : null]);
          return (
            <div className="field-row project-row" key={m.projectKey} data-testid="project-fields" data-project={m.projectKey}>
              <span className="field-name">
                <Verbatim from="github">{p.title}</Verbatim>
              </span>
              {narrow && iterationControl(m)}
              {p.statusFieldId && (
                <select
                  data-testid="status-select"
                  value={m.status ?? ''}
                  disabled={!canWrite || ro}
                  title={why}
                  {...whyParts}
                  onChange={(e) =>
                    void change({ kind: 'setStatus', key: item.key, projectKey: p.key, status: e.target.value || null }, t('看板「{project}」的状态已改', { project: p.title }))
                  }
                >
                  <option value="">{t('（无状态）')}</option>
                  {p.statusOptions.map((o) => (
                    <option key={o} value={o} data-verbatim="github">
                      {o}
                    </option>
                  ))}
                </select>
              )}
              <EditStatus mark={markFor('status', { projectKey: p.key })} field="status" />
              {ro && (
                <span className="small muted" data-testid="project-readonly">
                  {tNode('只读：这个账号不能修改看板「{project}」', { project: <Verbatim from="github">{p.title}</Verbatim> })}
                </span>
              )}
            </div>
          );
        })}
      </section>
      )}

      {!narrow && unfoldBtn && (
        <div className="timeline-tools small">
          <b>{t('动态')}</b>
          <span className="muted">
            {unfold === 'latest' ? t('只展开了最新一条，点标题展开其他') : unfold === 'all' ? t('已全部展开') : t('已全部收起')}
          </span>
          <div className="spacer" />
          {unfoldBtn}
        </div>
      )}
      <div className="timeline">
        {detail ? (
          <iframe
            ref={frameRef}
            title={t('评论')}
            data-testid="timeline-frame"
            data-render={frame.render}
            data-ready={readyRender === frame.render ? 'yes' : 'no'}
            sandbox={TIMELINE_SANDBOX}
            srcDoc={doc}
          />
        ) : (
          !loadError && <div className="muted center">{t('正在从 GitHub 读取…')}</div>
        )}
      </div>

      <section className="reply" data-testid="reply" onClick={replyCardClick}>
        <textarea
          data-testid="reply-input"
          data-keys="reply"
          ref={replyBox}
          // GitHub#898: a text box is two lines tall unless told so, whatever its min-height
          rows={1}
          onMouseDown={replyPress}
          value={reply}
          // GitHub#898: no key to press on a touchscreen
          placeholder={!canWrite ? t('离线时不能回复') : fingerInput() ? t('回复（支持 markdown）') : t('回复（支持 markdown）· 按 {key} 随时跳到这里', { key: keyText('reply') })}
          disabled={!canWrite || busy}
          onChange={(e) => changeReply(e.target.value)}
          onPaste={(e) => {
            if (!isImageOnlyPaste(e.clipboardData)) return;
            e.preventDefault();
            setPasted({ where: 'reply', copied: null });
          }}
        />
        {pasted?.where === 'reply' && (
          <PasteImageNotice
            copied={pasted.copied}
            onWeb={async () => {
              const copied = reply.trim() ? await copyText(reply) : null;
              setPasted({ where: 'reply', copied });
              void api().openExternal(item.url);
            }}
            onDismiss={() => setPasted(null)}
          />
        )}
        {escKept && reply.trim() && (
          <div className="banner warn draft-kept" data-testid="draft-esc-hint" ref={(el) => el?.scrollIntoView?.({ block: 'nearest' })}>
            {t('回复框里还有没发出的文字，按 Esc 不会收起面板（免得文字丢掉）。发出去、清空，或点右上角「收起 ›」（文字会丢）。')}
          </div>
        )}
        {preview !== null && (
          <iframe
            className="preview"
            title={t('预览')}
            data-testid="reply-preview"
            ref={previewRef}
            sandbox={PREVIEW_SANDBOX}
            srcDoc={previewDocument(preview, isDark, (src) => previewDrawn.get(`${isDark ? 'd' : 'l'}\n${src}`), item.url)}
          />
        )}
        {item.kind === 'pr' && pr && (
          <div className={`pr-bar${prOpen && pr.mergeStateStatus === 'CLEAN' ? ' mergeable' : ''}${conflict ? ' conflict' : ''}`} data-testid="pr-box" data-conflict={conflict ? 'yes' : 'no'}>
            {prFold && (
              <div className="pr-fold">
                <button data-testid="pr-fold" aria-expanded={prUnfolded} onClick={() => setPrUnfolded(!prUnfolded)}>
                  {prIcons}
                  <Icon name="chevron" />
                </button>
                {!prUnfolded && mergeBtn}
              </div>
            )}
            {(!prFold || prUnfolded) && (
            <>
            {conflict && (
              <div className="banner error" data-testid="pr-conflict">
                <Icon name="warn" />
                <span className="banner-text">
                  {tNode('{conflict}：这个 PR 和目标分支 {base} 有冲突，GitHub 不能合并。先在分支上解决冲突（或在网页上点「Resolve conflicts」），再回来合并。', {
                    conflict: <b>{t('有冲突')}</b>,
                    base: (
                      <code>
                        <Verbatim from="github">{pr.baseRef}</Verbatim>
                      </code>
                    ),
                  })}
                </span>
              </div>
            )}
            <div className="pr-line">
              {/* GitHub#260: one icon per state, its words on hover (and for screen readers); the colour comes from prStatus.ts alone */}
              <span className="pr-status" data-testid="pr-status">
                {pr.merged ? (
                  <span className="kind done">
                    <Icon name="pr-merged" />
                    {t('已合并')}
                  </span>
                ) : (
                  <>
                    {!prFold && prIcons}
                    <span
                      className="branch"
                      data-testid="pr-branch"
                      title={t('{head} → {base} · 提交 {sha}', { head: pr.headRef, base: pr.baseRef, sha: pr.headOid.slice(0, 7) })}
                      {...verbatimParts('github', [pr.headRef, pr.baseRef])}
                      tabIndex={0}
                    >
                      <span aria-hidden="true">
                        → <Verbatim from="github">{pr.baseRef}</Verbatim>
                      </span>
                      <span className="sr-only">
                        {tNode('{head} → {base} · 提交 {sha}', { head: <Verbatim from="github">{pr.headRef}</Verbatim>, base: <Verbatim from="github">{pr.baseRef}</Verbatim>, sha: pr.headOid.slice(0, 7) })}
                      </span>
                    </span>
                  </>
                )}
              </span>
              {prOpen && (
                <span className="pr-actions">
                  <select
                    data-testid="merge-method"
                    value={method}
                    onChange={(e) => {
                      const m = e.target.value as MergeMethod;
                      setPicked(m);
                      void Promise.resolve(api().setMergeMethod(item.repo, m)).catch(() => undefined);
                    }}
                    disabled={!canWrite || busy}
                    title={method ? tKey(METHOD_LABEL[method]) : undefined}
                  >
                    {pr.mergeMethods.map((m) => (
                      <option key={m} value={m}>
                        {tKey(METHOD_LABEL[m])}
                      </option>
                    ))}
                  </select>
                  {mergeBtn}
                  <button className="danger" data-testid="close-pr" disabled={!canWrite || busy || Boolean(lock)} title={offlineWhy ?? lockWhy} onClick={() => openAsk('close')}>
                    {t('关闭 PR…')}
                  </button>
                </span>
              )}
            </div>
            {prOpen && pr.mergeMethods.length === 0 && <div className="small err pr-note">{t('这个仓库没有开启任何合并方式')}</div>}
            </>
            )}
          </div>
        )}
        <div className="row end" data-testid="reply-buttons" ref={buttonRow}>
          {!narrow && closeIssueBtn}
          {!narrow && reopenIssueBtn}
          <div className="spacer" />
          {!narrow && previewBtn}
          {detailRead && (
            <span className="quick-actions" data-testid="quick-actions">
              {!narrow && blockedBtn}
              <button
                data-testid="hand-back"
                disabled={labelBlocked}
                data-comment={boxComment ? 'yes' : 'no'}
                title={
                  offlineWhy ??
                  lockWhy ??
                  renameWhy ??
                  (boxComment
                    ? issueClosed
                      ? t('先把回复框里的字作为评论发出，发成功后重新打开这个已关闭的 issue，再加上「{agent}」、去掉「{human}」（标签名在设置里改，{key}）', { agent: hb.agent, human: hb.human, key: keyText('handBack') })
                      : t('先把回复框里的字作为评论发出，发成功后再加上「{agent}」、去掉「{human}」（标签名在设置里改，{key}）', { agent: hb.agent, human: hb.human, key: keyText('handBack') })
                    : issueClosed
                      ? t('先发一条评论「{comment}」，发成功后重新打开这个已关闭的 issue，再加上「{agent}」、去掉「{human}」（回复框里写了字就改发那段字；标签名在设置里改，{key}）', { comment: autoComment, agent: hb.agent, human: hb.human, key: keyText('handBack') })
                      : t('先发一条评论「{comment}」，发成功后再加上「{agent}」、去掉「{human}」（回复框里写了字就改发那段字；标签名在设置里改，{key}）', { comment: autoComment, agent: hb.agent, human: hb.human, key: keyText('handBack') }))
                }
                {...verbatimParts('github', offlineWhy || lockWhy || renameWhy ? [] : [hb.agent, hb.human])}
                data-reopen={issueClosed ? 'yes' : 'no'}
                onClick={pressHandBack}
              >
                {issueClosed ? (boxComment ? t('评论、重新打开并交给 agent') : t('重新打开并交给 agent')) : boxComment ? t('评论并交给 agent') : t('交给 agent')}
                <kbd>{keyText('handBack')}</kbd>
              </button>
              {hb.autopilot && (
                <button
                  data-testid="autopilot"
                  data-comment={boxComment ? 'yes' : 'no'}
                  disabled={labelBlocked}
                  title={
                    offlineWhy ??
                    lockWhy ??
                    renameWhy ??
                    // GitHub#760: said first on a closed issue
                    (issueClosed ? t('这个 issue 已关闭，评论发出后、改标签前会先重新打开。') : '') +
                      (boxComment
                      ? state.autopilotConfirm
                        ? t('先把回复框里的字作为评论发出，发成功后再加上「{label}」再交给 agent：复审通过、检查通过后由 daemon 自动合并（标签名在设置里改）（{key}）', { label: hb.autopilot, key: keyText('autopilot') })
                        : t('先把回复框里的字作为评论发出，发成功后再加上「{label}」再交给 agent：复审通过、检查通过后由 daemon 自动合并（标签名在设置里改）；已设为不再提示，点了直接托管（设置里可改回）（{key}）', { label: hb.autopilot, key: keyText('autopilot') })
                      : state.autopilotConfirm
                        ? t('先发一条评论「{comment}」，发成功后再加上「{label}」再交给 agent：复审通过、检查通过后由 daemon 自动合并（回复框里写了字就改发那段字；标签名在设置里改）（{key}）', { comment: autoComment, label: hb.autopilot, key: keyText('autopilot') })
                        : t('先发一条评论「{comment}」，发成功后再加上「{label}」再交给 agent：复审通过、检查通过后由 daemon 自动合并（回复框里写了字就改发那段字；标签名在设置里改）；已设为不再提示，点了直接托管（设置里可改回）（{key}）', { comment: autoComment, label: hb.autopilot, key: keyText('autopilot') }))
                  }
                  {...verbatimParts('github', offlineWhy || lockWhy || renameWhy ? [] : [hb.autopilot])}
                  data-reopen={issueClosed ? 'yes' : 'no'}
                  onClick={pressAutopilot}
                >
                  {`${issueClosed ? (boxComment ? t('评论、重新打开并托管（自动合并）') : t('重新打开并托管（自动合并）')) : boxComment ? t('评论并托管（自动合并）') : t('托管（自动合并）')}${state.autopilotConfirm ? '…' : ''}`}
                  <kbd>{keyText('autopilot')}</kbd>
                </button>
              )}
            </span>
          )}
          <button className="primary" data-testid="reply-send" disabled={sendBlocked} title={t('发送（{key}）', { key: keyText('send') })} onClick={() => void send()}>
            {t('发送')}
            <kbd>{keyText('send')}</kbd>
          </button>
        </div>
      {narrow && moreOpen && (
        <div className="sheet-backdrop" data-testid="detail-more-backdrop" onClick={() => setMoreOpen(false)}>
          {/* any press inside does its button's work and puts the sheet away */}
          <div className="sheet" role="dialog" aria-label={t('更多')} data-testid="detail-more-sheet" onClick={() => setMoreOpen(false)}>
            <button data-testid="detail-more-web" onClick={() => void api().openExternal(item.url)}>
              {t('在 GitHub 网页上看')}
            </button>
            {previewBtn}
            {detailRead && blockedBtn}
            {unfoldBtn}
            {/* GitHub#800: from the head, so it keeps to one line */}
            <button data-testid="detail-more-refresh" onClick={refreshHere}>
              {t('刷新这一条')}
            </button>
            <button data-testid="detail-more-fields" aria-pressed={fieldsShown} onClick={() => showFields(!fieldsShown)}>
              {fieldsShown ? t('收起标签、里程碑、看板字段') : t('显示标签、里程碑、看板字段')}
            </button>
            {closeIssueBtn}
            {reopenIssueBtn}
            <button className="sheet-cancel" data-testid="detail-more-cancel">
              {t('取消')}
            </button>
          </div>
        </div>
      )}
      </section>

      {ask === 'merge' && pr && method && (
        <ConfirmDialog
          title={t('合并 PR #{number}？', { number: item.number })}
          confirmLabel={t('确认合并')}
          busy={busy}
          onCancel={cancelAsk}
          onConfirm={async () => {
            if (await startOp({ kind: 'merge', key: item.key, method, headOid: pr.headOid }, true)) setAsk(null);
          }}
        >
          <ResultBanner note={dialogNote} testid="dialog-result" />
          <p>
            {tNode('把 {head} 合进 {base}，方式：{method}。', {
              head: (
                <code>
                  <Verbatim from="github">{pr.headRef}</Verbatim>
                </code>
              ),
              base: (
                <code>
                  <Verbatim from="github">{pr.baseRef}</Verbatim>
                </code>
              ),
              method: tKey(METHOD_LABEL[method]),
            })}
          </p>
        </ConfirmDialog>
      )}
      {blockedOpen && <BlockedDialog item={item} state={state} items={data.items} onClose={() => setBlockedOpen(false)} />}
      {ask === 'autopilot' && (
        <ConfirmDialog
          title={
            dialogComment
              ? issueClosed
                ? t('评论、重新打开并托管 issue #{number}？', { number: item.number })
                : t('评论并托管 {kind} #{number}？', { kind: item.kind === 'pr' ? 'PR' : 'issue', number: item.number })
              : issueClosed
                ? t('重新打开并托管 issue #{number}？', { number: item.number })
                : t('托管 {kind} #{number}？', { kind: item.kind === 'pr' ? 'PR' : 'issue', number: item.number })
          }
          confirmLabel={t('确认托管')}
          busy={busy}
          onCancel={cancelAsk}
          onConfirm={async () => {
            // the tick counts only with "确认托管": "取消" keeps asking
            if (noMoreAsk) void Promise.resolve(api().setAutopilotConfirm(false)).catch(() => undefined);
            if (await runAutopilot()) setAsk(null);
          }}
        >
          <ResultBanner note={dialogNote} testid="dialog-result" />
          <div data-testid="autopilot-explain">
            {dialogComment ? (
              <>
                <p data-testid="autopilot-explain-comment">{dialogAuto ? t('回复框是空的，先发一条评论：') : retryFrom ? t('先发出上一次没发出去的评论：') : t('先发出回复框里的评论：')}</p>
                <blockquote className="op-comment" data-testid="autopilot-comment">
                  <Verbatim from="user">{dialogComment}</Verbatim>
                </blockquote>
                <p data-testid="autopilot-explain-labels">
                  {tNode('评论发成功后，再加上标签 {autopilot} 和 {agent}、去掉 {human}。评论没发成功就什么标签都不动，这段话留着可以放回回复框。', labelCodes)}
                </p>
              </>
            ) : (
              <p data-testid="autopilot-explain-labels">
                {tNode('会加上标签 {autopilot} 和 {agent}、去掉 {human}。', labelCodes)}
              </p>
            )}
            {issueClosed && <p data-testid="autopilot-explain-reopen">{dialogComment ? t('这个 issue 已关闭：评论发成功后先重新打开，再改标签；没能重新打开就什么标签都不动。') : t('这个 issue 已关闭：先重新打开，再改标签；没能重新打开就什么标签都不动。')}</p>}
            <p data-testid="autopilot-explain-then">{t('agent 接手，从方案到合并不再等你确认；独立复审通过、检查通过后由 daemon 自动合并。')}</p>
            <p data-testid="autopilot-explain-stop">
              {tNode('要叫停，在网页上去掉 {autopilot} 标签。只有维护者亲手加的托管标签才算数。', labelCodes)}
            </p>
          </div>
          <label className="row small">
            <input type="checkbox" data-testid="autopilot-no-more-ask" checked={noMoreAsk} disabled={busy} onChange={(e) => setNoMoreAsk(e.target.checked)} />
            {t('不再提示，以后点「托管」直接执行（设置里可改回）')}
          </label>
        </ConfirmDialog>
      )}
      {editing && (
        <ConfirmDialog
          title={editing.kind === 'body' ? t('编辑正文') : t('编辑评论')}
          confirmLabel={t('保存到 GitHub')}
          busy={busy}
          disabled={editing.text === editing.source || (editing.kind === 'comment' && !editing.text.trim())}
          dirty={editing.text !== editing.source}
          onCancel={() => {
            setEditing(null);
            dropFrom(editFrom);
            if (pasted?.where === 'edit') setPasted(null);
          }}
          onConfirm={async () => {
            // GitHub#489: the controller saves it; the editor closes at once. Only a refusal before it was
            // recorded (nothing sent) is said here, and the editor stays with the text
            const s = await api().startSend({ kind: 'editEntry', key: item.key, entryId: editing.entryId, body: editing.text, seenSource: editing.source });
            if (!session.current()) return;
            if (!s.ok) return void setEditNote({ kind: 'error', text: s.error ?? t('没有保存') });
            setEditing(null);
            setEditNote(null);
            editFrom.current = null;
            if (pasted?.where === 'edit') setPasted(null);
          }}
        >
          <textarea
            className="edit-box"
            data-testid="edit-input"
            value={editing.text}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            onPaste={(e) => {
              if (!isImageOnlyPaste(e.clipboardData)) return;
              e.preventDefault();
              setPasted({ where: 'edit', copied: null });
            }}
          />
          {pasted?.where === 'edit' && (
            <PasteImageNotice
              copied={pasted.copied}
              onWeb={async () => {
                const copied = await copyText(editing.text);
                setPasted({ where: 'edit', copied });
                void api().openExternal(editing.url || item.url);
              }}
              onDismiss={() => setPasted(null)}
            />
          )}
          <ResultBanner note={editNote} testid="edit-result" />
        </ConfirmDialog>
      )}
      {titleEdit && (
        <ConfirmDialog
          title={t('编辑标题')}
          confirmLabel={t('保存到 GitHub')}
          busy={busy}
          disabled={!titleEdit.text.trim() || titleEdit.text.trim() === titleEdit.seen}
          dirty={titleEdit.text !== titleEdit.seen}
          onCancel={() => {
            setTitleEdit(null);
            dropFrom(titleFrom);
          }}
          onConfirm={async () => {
            // GitHub#489: as an edit above — the controller saves it, the dialog closes at once
            const s = await api().startSend({ kind: 'editTitle', key: item.key, title: titleEdit.text, seenTitle: titleEdit.seen });
            if (!session.current()) return;
            if (!s.ok) return void setTitleNote({ kind: 'error', text: s.error ?? t('没有保存') });
            setTitleEdit(null);
            setTitleNote(null);
            titleFrom.current = null;
          }}
        >
          {/* not in a form: a plain Enter submits nothing — only the button or ⌘↩ (as in every dialog) */}
          <input
            ref={titleInput}
            className="title-box"
            data-testid="edit-title-input"
            aria-label={t('标题')}
            value={titleEdit.text}
            onChange={(e) => setTitleEdit({ ...titleEdit, text: e.target.value })}
          />
          <ResultBanner note={titleNote} testid="edit-title-result" />
        </ConfirmDialog>
      )}
      {ask === 'close' && (
        <ConfirmDialog
          title={t('关闭 PR #{number}（不合并）？', { number: item.number })}
          confirmLabel={t('确认关闭')}
          danger
          busy={busy}
          onCancel={cancelAsk}
          onConfirm={async () => {
            // the comment now lives in the operation (kept until it went out, or dropped by hand)
            if (!(await startOp({ kind: 'closePr', key: item.key, comment: closeComment }, true))) return;
            setCloseComment('');
            setAsk(null);
          }}
        >
          <ResultBanner note={dialogNote} testid="dialog-result" />
          <textarea data-testid="close-comment" placeholder={t('可选：附一句评论（关闭成功后发出）')} value={closeComment} onChange={(e) => setCloseComment(e.target.value)} />
        </ConfirmDialog>
      )}
      {ask === 'closeIssue' && (
        <ConfirmDialog
          title={t('关闭 issue #{number}？', { number: item.number })}
          confirmLabel={t('确认关闭')}
          danger
          busy={busy}
          onCancel={cancelAsk}
          onConfirm={async () => {
            if (!(await startOp({ kind: 'closeIssue', key: item.key, reason: closeReason, comment: closeComment }, true))) return;
            setCloseComment('');
            setAsk(null);
          }}
        >
          <ResultBanner note={dialogNote} testid="dialog-result" />
          <div className="close-reasons" data-testid="close-reason">
            {ISSUE_CLOSE_REASONS.map((r) => (
              <label key={r} className="radio">
                <input type="radio" name="close-reason" value={r} data-testid={`close-reason-${r}`} checked={closeReason === r} onChange={() => setCloseReason(r)} />
                <b>{tKey(CLOSE_REASON[r].name)}</b>
                <span className="muted">{tKey(CLOSE_REASON[r].hint)}</span>
              </label>
            ))}
          </div>
          <textarea data-testid="close-comment" placeholder={t('可选：附一句评论（关闭成功后发出）')} value={closeComment} onChange={(e) => setCloseComment(e.target.value)} />
        </ConfirmDialog>
      )}
      {ask === 'reopenIssue' && (
        <ConfirmDialog
          title={t('重新打开 issue #{number}？', { number: item.number })}
          confirmLabel={t('确认重新打开')}
          busy={busy}
          onCancel={cancelAsk}
          onConfirm={async () => {
            // GitHub#753: like a close — the comment now lives in the operation, the dialog closes at once
            if (!(await startOp({ kind: 'reopenIssue', key: item.key, comment: closeComment }, true))) return;
            setCloseComment('');
            setAsk(null);
          }}
        >
          <ResultBanner note={dialogNote} testid="dialog-result" />
          <div className="muted small" data-testid="reopen-note">
            {t('在 GitHub 上把它改回「开」，标签不动。附了评论就先发评论，评论发出后再重新打开。')}
          </div>
          <textarea data-testid="reopen-comment" placeholder={t('可选：附一句评论（先发出，再重新打开）')} value={closeComment} onChange={(e) => setCloseComment(e.target.value)} />
        </ConfirmDialog>
      )}
    </>,
  );
}
