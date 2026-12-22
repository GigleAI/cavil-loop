// GitHub#488: the window's one notice area. Every result the controller holds — an operation (close,
// merge, 托管, 交给 agent, 等前置), a new issue on its way or what came of it, changes not saved, and
// (GitHub#489) a reply / an edited body, comment or title / a ticked box — is
// said here, under the tab bar and above every page, whichever page / tab / panel is showing. Nowhere
// else says them (not the detail, not above the board), so each is said exactly once. What each notice
// says comes from the same rules as before; GitHub#490: which buttons each has is one rule per kind
// (shared/ops.ts opActions, shared/sends.ts sendActions, shared/noticeTone.ts createActions) — at most
// 「重试」, one way out and ×, what 「重试」 does following how sure the outcome is.
// Newest on top; three at most, the rest folded behind 「还有 N 条」. A click in it never puts the floating
// panel away (like the tab bar): its buttons act on the item the panel may well be showing.

import { useRef, useState } from 'react';
import type { AppState, BoardData, CreateJob } from '../shared/types';
import { writesEnabled } from '../data/board';
import { createActions, createFailures, createTone, editsTone } from '../shared/noticeTone';
import type { OpRecord } from '../shared/ops';
import { api } from './api';
import { Icon } from './Icons';
import { copyText } from './pasteImage';
import { OpNotice } from './OpNotice';
import { LabelJobNotice } from './LabelJobNotice';
import { RenameNotice, RenameWatchNotice } from './RenameNotice';
import { SendNotice } from './SendNotice';
import { sendShown } from '../shared/sends';
import { EditIssues } from './DetailPanel';
import type { OpenIntent } from './BoardView';
import type { OpenHow } from './OpenMenu';
import { noticeOrder } from './noticeOrder';
import { KEEPS_PANEL } from './outsideClick';
import { t, translate, zhKey } from '../shared/i18n';
import { tNode } from './tNode';
import { Verbatim } from './Verbatim';
import { useNarrow } from './narrow';

/** how many notices show before the rest fold behind 「还有 N 条」 */
export const NOTICE_SHOWN = 3;
/** GitHub#800: on a phone the notices took up to half the screen — one shows, the rest fold the same way */
export const NOTICE_SHOWN_NARROW = 1;

type Entry = { id: string; order: number; node: React.ReactNode };

export function NoticeArea({
  state,
  data,
  open,
  onDraft,
}: {
  state: AppState;
  data: BoardData;
  open: (key: string, how: OpenHow, intent?: OpenIntent | null) => void;
  /** a failed create's 重新打开草稿: the new-issue dialog on the board, with that draft */
  onDraft: (d: CreateJob['draft']) => void;
}) {
  const seen = useRef(new Map<string, number>());
  const next = useRef({ n: 0 });
  const [all, setAll] = useState(false);
  const narrow = useNarrow();
  const openFloat = (key: string) => open(key, 'float');
  const entries: Entry[] = [];
  for (const r of state.ops) {
    if (r.dismissed) continue;
    entries.push({
      id: `op:${r.id}`,
      order: r.startedAt,
      node: (
        <OpNotice
          key={`op:${r.id}`}
          r={r}
          prefix={
            <>
              <Verbatim from="github">{r.repo}</Verbatim>#{r.number}
              {t('：')}
            </>
          }
          onOpen={openFloat}
          onBlocked={(x: OpRecord) => open(x.key, 'float', { opId: x.id, what: 'retry' })}
        />
      ),
    });
  }
  // GitHub#489: replies / edits / ticked boxes
  for (const r of state.sends) {
    if (!sendShown(r)) continue;
    entries.push({ id: `send:${r.id}`, order: r.startedAt, node: <SendNotice key={`send:${r.id}`} r={r} onOpen={openFloat} /> });
  }
  for (const j of state.creates) {
    // GitHub#258: created, only boards not ticked still being watched: nothing to say
    if (j.status === 'watching') continue;
    entries.push({ id: `create:${j.id}`, order: Number.MAX_SAFE_INTEGER - 1e6 + j.id, node: <CreateBar key={`create:${j.id}`} job={j} onOpen={openFloat} onDraft={onDraft} /> });
  }
  // GitHub#559: presses of "建标签"
  for (const j of state.labelJobs ?? []) {
    if (j.dismissed) continue;
    entries.push({ id: `label:${j.id}`, order: j.startedAt, node: <LabelJobNotice key={`label:${j.id}`} job={j} web={state.githubWeb} /> });
  }
  // GitHub#569: flow label renames, and the label check a daemon keeps after one
  for (const j of state.renameJobs ?? []) {
    if (j.dismissed) continue;
    entries.push({ id: `rename:${j.id}`, order: j.startedAt, node: <RenameNotice key={`rename:${j.id}`} job={j} /> });
  }
  for (const w of state.renameWatches ?? []) entries.push({ id: `rename-watch:${w.key}`, order: Number.MAX_SAFE_INTEGER - 2e6, node: <RenameWatchNotice key={`rename-watch:${w.key}`} w={w} /> });
  if (state.editsNeedingAction) entries.push({ id: 'edits', order: Number.MAX_SAFE_INTEGER, node: <EditsNotice key="edits" state={state} data={data} onOpen={openFloat} /> });
  const order = noticeOrder(entries, seen.current, next.current);
  if (!entries.length) return null;
  const byId = new Map(entries.map((e) => [e.id, e]));
  const limit = narrow ? NOTICE_SHOWN_NARROW : NOTICE_SHOWN;
  const more = order.length - limit;
  const shown = all || more <= 0 ? order : order.slice(0, limit);
  return (
    <div className="notice-area" data-testid="notice-area" data-count={order.length} role="region" aria-label={t('操作结果')} {...{ [KEEPS_PANEL]: '' }}>
      {shown.map((id) => byId.get(id)!.node)}
      {more > 0 && (
        <button className="link notice-more" data-testid="notice-more" data-more={more} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? t('收起，只看最新 {n} 条', { n: limit }) : t('还有 {n} 条', { n: more })}
        </button>
      )}
    </div>
  );
}

/**
 * The items with a change not saved / not confirmed, each once: the board data can carry one item in several
 * rows (two iterations, two Projects), its changes are the same record (said once, GitHub#488).
 */
export function itemsWithIssues(data: BoardData): BoardData['items'] {
  const seen = new Set<string>();
  return data.items.filter((i) => {
    if (seen.has(i.key) || !i.edits?.some((m) => m.status === 'failed' || m.status === 'unconfirmed')) return false;
    seen.add(i.key);
    return true;
  });
}

/** the changes not saved: the bar for all of them, then each item's own list */
function EditsNotice({ state, data, onOpen }: { state: AppState; data: BoardData; onOpen: (key: string) => void }) {
  const items = itemsWithIssues(data);
  return (
    <div className="notice-edits" data-testid="notice-edits">
      <EditsBar state={state} data={data} onOpen={onOpen} />
      {items.map((i) => (
        <EditIssues
          key={i.key}
          marks={i.edits ?? []}
          canWrite={writesEnabled(state.sync)}
          resending={state.editsResending}
          about={
            <button className="link edit-issues-about" data-testid="edit-issues-item" data-key={i.key} onClick={() => onOpen(i.key)}>
              <Verbatim from="github">{i.repo}</Verbatim>#{i.number}
              {t('：')}
            </button>
          }
        />
      ))}
    </div>
  );
}

/**
 * GitHub#229: changes that need the user (not saved / not confirmed), also the ones left
 * from the last run. GitHub#488: each item's own list (both values side by side, its own
 * resend / give-up buttons) follows right under it — no longer in the item's detail.
 */
function EditsBar({ state, data, onOpen }: { state: AppState; data: BoardData; onOpen: (key: string) => void }) {
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  if (!state.editsNeedingAction) return null;
  const items = itemsWithIssues(data);
  const go = async (fn: () => Promise<{ ok: boolean; error: string | null } | void>) => {
    setWorking(true);
    setResult(null);
    try {
      const r = await fn();
      if (r && !r.ok) setResult(r.error);
    } finally {
      setWorking(false);
    }
  };
  // GitHub#357: blue while a resend a person asked for is running (the controller's fact, the same one the detail reads)
  const sending = state.editsResending.length > 0;
  const tone = editsTone(sending);
  return (
    <div className={`banner ${tone}`} data-testid="edits-bar" data-count={state.editsNeedingAction} data-kind={tone}>
      {sending ? <span className="spin" aria-hidden="true" /> : <Icon name="warn" />}
      <span className="banner-text">
        {t('有 {n} 处修改没保存上或没确认保存到 GitHub', { n: state.editsNeedingAction })}
        {sending && <span data-testid="edits-bar-sending">{t('；正在重新发送…')}</span>}
        {items.length > 0 &&
          tNode('（{items}；下面逐条列出两边的值）', {
            items: items.map((i, n) => (
              <span key={i.key}>
                {n > 0 && t('、')}
                <button className="link" data-testid="edits-bar-item" onClick={() => onOpen(i.key)}>
                  <Verbatim from="github">{i.repo.split('/')[1]}</Verbatim> #{i.number}
                </button>
              </span>
            )),
          })}
        {t('。')}{' '}
        <button className="link" data-testid="edits-resend-all" disabled={working || sending || !writesEnabled(state.sync)} onClick={() => void go(() => api().resendAllEdits())}>
          {t('全部重新发送')}
        </button>
        <button className="link" data-testid="edits-abandon-all" disabled={working} onClick={() => void go(() => api().abandonAllEdits())}>
          {t('全部放弃')}
        </button>
        {result && (
          <span className="small" data-testid="edits-bar-result">
            {' '}
            {result}
          </span>
        )}
      </span>
    </div>
  );
}

/**
 * GitHub#229: one new issue on its way, or what came of it. Only "surely nothing was created" gives the draft back
 * or creates again. GitHub#490: at most 「重试」, one way out and × (shared/noticeTone.ts: createActions).
 */
export function CreateBar({ job, onOpen, onDraft }: { job: CreateJob; onOpen: (key: string) => void; onDraft: (d: CreateJob['draft']) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const [working, setWorking] = useState(false);
  // GitHub#357: the colour, "running" and why the last attempt failed all come from the job itself
  // (shared/noticeTone.ts), never from this bar's own memory of a click
  const tone = createTone(job);
  const mark = tone === 'busy' ? <span className="spin" aria-hidden="true" /> : <Icon name="warn" />;
  const busy = working || job.retrying === true || (job.watch ?? []).some((w) => w.busy === true);
  const failures = createFailures(job);
  const a = createActions(job);
  const go = async (f: () => Promise<{ ok: boolean; error: string | null }>) => {
    setWorking(true);
    setProblem(null);
    try {
      const out = await f();
      if (!out.ok) setProblem(out.error ?? t('没有成功'));
    } finally {
      setWorking(false);
    }
  };
  const close = a.close && (
    <button className="banner-close" aria-label={t('关闭提示')} title={t('关闭提示')} data-testid="create-bar-close" onClick={() => void api().dismissCreate(job.id)}>
      <Icon name="x" />
    </button>
  );
  const retryButton = a.retry && (
    <button
      className="link"
      data-testid="create-retry"
      data-retry={a.retry}
      disabled={busy}
      title={a.retry === 'look' ? t('只查一次最近建的同标题 issue，不会再建') : undefined}
      onClick={() => void go(() => (a.retry === 'recreate' ? api().createRetry(job.id) : a.retry === 'look' ? api().createLook(job.id) : api().retryCreateProjects(job.id)))}
    >
      {a.retry === 'recreate' ? t('重试') : a.retry === 'look' ? t('再查一次') : t('再试加入看板')}
    </button>
  );
  const fallback = (() => {
    if (a.fallback === 'openItem')
      return (
        <button className="link" data-testid="create-fallback" data-fallback="openItem" onClick={() => job.createdKey && onOpen(job.createdKey)}>
          {t('打开 #{number}', { number: job.number ?? '' })}
        </button>
      );
    if (a.fallback === 'webList')
      return (
        <button
          className="link"
          data-testid="create-fallback"
          data-fallback="webList"
          title={t('先把草稿复制到剪贴板，再打开 GitHub 上最近建的 issue')}
          onClick={() =>
            void (async () => {
              setCopied(Boolean(await copyText(`${job.draft.title}\n\n${job.draft.body}`)));
              await api()
                .openExternal(`https://github.com/${job.repo}/issues?q=${encodeURIComponent('is:issue author:@me sort:created-desc')}`)
                .then(() => setProblem(null))
                .catch((e) => setProblem(t('没能打开 GitHub 页面：{reason}', { reason: (e as Error)?.message ?? String(e) })));
            })()
          }
        >
          {t('到 GitHub 上看最近建的 issue')}
        </button>
      );
    if (a.fallback === 'reopenDraft')
      return (
        <button
          className="link"
          data-testid="create-fallback"
          data-fallback="reopenDraft"
          onClick={() => {
            onDraft(job.draft);
            void api().dismissCreate(job.id);
          }}
        >
          {t('重新打开草稿')}
        </button>
      );
    return null;
  })();
  const said = (
    <>
      {copied !== null && (
        <span className={`small ${copied ? 'muted' : 'err'}`} data-testid="create-copied">
          {' '}
          {copied ? t('草稿已复制') : t('复制失败')}
        </span>
      )}
      {problem && (
        <span className="small err" data-testid="create-problem">
          {' '}
          {problem}
        </span>
      )}
    </>
  );
  // GitHub#258: created, only boards not ticked still being watched: nothing to say
  if (job.status === 'watching') return null;
  if (job.status === 'running')
    return (
      <div className={`banner ${tone}`} data-testid="create-bar" data-status="running" data-kind={tone}>
        <span className="spin" aria-hidden="true" />
        <span className="banner-text">{tNode('正在新建「{title}」… 建好后自动打开它', { title: <Verbatim from="user">{job.title}</Verbatim> })}</span>
      </div>
    );
  if (job.status === 'partial')
    return (
      <div className={`banner ${tone} closable`} data-testid="create-bar" data-status="partial" data-kind={tone}>
        {mark}
        <span className="banner-text">
          <b>{t('#{number} 已建好', { number: job.number ?? '' })}</b>
          {t('，')}
          {createdButRest(job.message, job.number)}{' '}
          {(job.boards ?? []).some((b) => b.state === 'missing' || b.open) && job.retrying && (
            <span className="small muted" data-testid="create-retrying">
              {' '}
              {t('正在再试加入看板…')}
            </span>
          )}
          {/* GitHub#258: a board that took it in by itself holds another value — a choice of where it goes, not a retry */}
          {(job.watch ?? [])
            .filter((w) => w.state === 'human')
            .map((w) => (
              <button
                key={w.projectKey}
                className="link"
                data-testid="create-watch-apply"
                data-project={w.projectKey}
                disabled={busy}
                onClick={() => void api().applyCreateWatch(job.id, w.projectKey)}
              >
                {tNode('在「{board}」改成「{value}」', { board: <Verbatim from="github">{w.title}</Verbatim>, value: <Verbatim from="github">{w.label}</Verbatim> })}
              </button>
            ))}
          <span className="op-buttons">
            {retryButton}
            {fallback}
          </span>
          {failures.length > 0 && !busy && (
            <span className="small err" data-testid="create-retry-error">
              {' '}
              {failures.join(t('；'))}
            </span>
          )}
          {said}
        </span>
        {close}
      </div>
    );
  if (job.status === 'unknown')
    return (
      <div className={`banner ${tone} closable`} data-testid="create-bar" data-status="unknown" data-kind={tone}>
        {mark}
        <span className="banner-text">
          <b>{tNode('不确定「{title}」有没有建好', { title: <Verbatim from="user">{job.title}</Verbatim> })}</b>
          {t('：{message}。GitHub 可能稍后才建出来，查到的同标题 issue 只供核对，这里不会再建。', { message: job.message ?? '' })}
          {job.looking && <span data-testid="create-looking">{t('正在查最近建的同标题 issue…')}</span>}
          {job.lookError && !job.looking && <span data-testid="create-look-error">{t('没能查到最近建的 issue：{problem}。', { problem: job.lookError })}</span>}{' '}
          {job.candidates && !job.looking && (
            <span className="small muted" data-testid="create-candidates">
              {' '}
              {job.candidates.length
                ? t('最近 10 分钟你在这个仓库建的同标题 issue（待核对，不代表就是这一次建的）：')
                : t('没找到最近 10 分钟你在这个仓库建的同标题 issue（原请求仍可能稍后完成）')}
              {job.candidates.map((c) => (
                <a key={c.number} href={c.url} data-testid="create-candidate" onClick={(e) => (e.preventDefault(), void api().openExternal(c.url))}>
                  {' '}
                  #{c.number}
                </a>
              ))}
            </span>
          )}
          <span className="op-buttons">
            {retryButton}
            {fallback}
          </span>
          {said}
        </span>
        {close}
      </div>
    );
  return (
    <div className={`banner ${tone} closable`} data-testid="create-bar" data-status="failed" data-kind={tone}>
      <Icon name="warn" />
      <span className="banner-text">
        {tNode('没能新建「{title}」：{message}。', { title: <Verbatim from="user">{job.title}</Verbatim>, message: job.message ?? '' })}{' '}
        <span className="op-buttons">
          {retryButton}
          {fallback}
        </span>
        {said}
      </span>
      {close}
    </div>
  );
}

/**
 * GitHub#472: the bar already says "#N 已建好，"; of the controller's / the create step's message
 * (`issue #N 已建好，但{problems}`, worded in either language — it may predate a switch) only the
 * "但…" part follows. Any other message is shown whole.
 */
const CREATED_BUT = zhKey('issue #{number} 已建好，但{problems}');
export function createdButRest(message: string | null | undefined, number: number | null | undefined): string {
  if (!message) return '';
  for (const l of ['zh', 'en'] as const) {
    const head = translate(l, CREATED_BUT, { number: number ?? '', problems: '' });
    if (message.startsWith(head)) return t('但{problems}', { problems: message.slice(head.length) });
  }
  return message;
}
