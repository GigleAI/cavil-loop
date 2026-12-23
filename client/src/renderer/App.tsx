import { useEffect, useMemo, useRef, useState } from 'react';
import type { Snapshot } from '../shared/ipc';
import type { CreateJob, Layout } from '../shared/types';
import { parseFilter } from '../shared/filter';
import { api } from './api';
import { LoginView } from './LoginView';
import { BoardView, type BoardMove, type BoardWarnings, type OpenIntent } from './BoardView';
import { DetailPanel, draftDirty, type HandOffStart, type ResultNote, type TabDraft } from './DetailPanel';
import { TabBar } from './TabBar';
import { TopBar, useWindowFrame } from './TopBar';
import { ConfirmDialog } from './ConfirmDialog';
import { OPENS_ITEM } from './outsideClick';
import { HOME, afterClose, autoCloseVerdict, handOffCloseVerdict, replyLeftAfterHandOff, stepTab, tabAt, type AutoCloseKind } from '../shared/tabs';
import { NoticeArea } from './NoticeArea';
import { OpenMenu, type OpenHow, type OpenMenuAt } from './OpenMenu';
import type { WriteAction } from '../shared/actions';
import { SettingsView } from './SettingsView';
import { AppKindHelp } from './AppKindHelp';
import { useQuery } from './query';
import { dismiss, isShown, notifyWarningIds, reconcile, warningIds, type Dismissed } from './warnings';
import { useKeyboard, useShortcuts } from './keyboard';
import { ShortcutHelp } from './ShortcutHelp';
import { FindBar } from './FindBar';
import { closeFind, openFind, stepFind } from './findInPage';
import { setCustomKeys, type CustomKeys } from './shortcuts';
import { SLICE_DONE, SLICE_INBOX } from '../data/inbox';
import type { SettingsIntent } from './EmptyGuide';
import { t } from '../shared/i18n';
import { handBackFor } from '../shared/repoLabels';
import { NarrowContext, useWindowNarrow } from './narrow';
import { NarrowNav, narrowPlace, narrowTitle, narrowView } from './NarrowNav';
import type { NarrowPlace } from '../shared/layout';

/** GitHub#442: the "tab" the close question / ⌘W is about when it is the floating panel (never an item key) */
const FLOAT = '\u0000float';

/**
 * GitHub#447: where a close (issue or PR) was started — one life of a tab (`life`: closed and opened
 * again, the same item is another tab), or one opening of the floating panel (`n`: the panel showing
 * another item, or opened again, is another place)
 */
type CloseOrigin = { where: 'tab'; key: string; life: number } | { where: 'float'; key: string; n: number };
/** a place kept open with the line saying why, and what it was kept after (GitHub#633) */
type Held = { id: string; kind: AutoCloseKind } & CloseOrigin;

/** a shortcut that needs the board (GitHub#192): taken once by the board, then dropped */
export type BoardRequest = { kind: 'search' | 'newIssue'; seq: number; /** GitHub#488: a failed create's 重新打开草稿 (from the notice area) */ draft?: CreateJob['draft'] };

export function App() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const [page, setPage] = useState<'board' | 'settings'>('board');
  const pageRef = useRef(page);
  pageRef.current = page;
  // GitHub#401: the empty board's buttons open Settings with the picker open, or the address box focused
  const [intent, setIntent] = useState<{ what: SettingsIntent; seq: number } | null>(null);
  const intentSeq = useRef(0);
  const [help, setHelp] = useState(false);
  const openHelp = () => setHelp(true);
  // GitHub#471: the page says which language it is in (screen readers, hyphenation, fonts)
  const lang = snap?.state.lang;
  useEffect(() => {
    if (lang) document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  }, [lang]);
  useEffect(() => {
    let alive = true;
    const off = api().subscribe((s) => alive && setSnap(s));
    api()
      .get()
      .then((s) => alive && setSnap(s));
    // GitHub#569: a flow label rename left unfinished on this computer (the app closed half way) is said at once
    void api()
      .labelRenameScan?.()
      ?.catch(() => undefined);
    return () => {
      alive = false;
      off();
    };
  }, []);

  // The search box text and the closed yellow bars live here, not in the
  // board: the board is unmounted while the settings page is up, and a
  // problem that clears (or a filter an import replaces) meanwhile must still
  // drop the record (GitHub#153). Closed bars are kept for this run only.
  // ---- GitHub#397: detail tabs ----
  // The board is the fixed home tab; every opened issue / PR is a tab (the list is the controller's,
  // `state.tabs`, kept on this machine). Which tab is in front is this window's own. Only the tab in
  // front has its detail mounted; what a tab holds unsent is kept here per tab (`drafts`).
  const tabs = snap?.state.tabs ?? [];
  const tabKeys = tabs.map((t) => t.key);
  const [active, setActive] = useState<string>(HOME);
  // a tab that is gone (closed, signed out) is not in front any more
  const front = tabKeys.includes(active) ? active : HOME;
  const frontRef = useRef(front);
  frontRef.current = front;
  const keysRef = useRef(tabKeys);
  keysRef.current = tabKeys;
  // GitHub#447 (PR #454 code review round 1): every tab gets a life of its own when it shows up; closed and
  // opened again — by any way — it is another life, so a close started in the old tab never puts away the new one
  const tabLife = useRef(new Map<string, number>());
  const lifeSeq = useRef(0);
  for (const k of [...tabLife.current.keys()]) if (!tabKeys.includes(k)) tabLife.current.delete(k);
  for (const k of tabKeys) if (!tabLife.current.has(k)) tabLife.current.set(k, ++lifeSeq.current);
  const lifeOf = (k: string) => tabLife.current.get(k) ?? -1;
  /** every time a tab comes to the front is its own opening of the detail (its React key) */
  const [opening, setOpening] = useState<{ n: number; intent: OpenIntent | null }>({ n: 0, intent: null });
  const drafts = useRef(new Map<string, TabDraft>());
  const [askClose, setAskClose] = useState<string | null>(null);
  // Everything the window keeps per tab belongs to the account it was typed under (code review round 1:
  // a reply typed before a sign-out came back after signing in again, also as another account). Leaving
  // "signed in" or another account showing ends this account's window state; a late report from a
  // detail of the ended account (its draft) is dropped by its generation.
  const account = snap?.state.phase === 'ready' ? `ready:${snap.state.viewer ?? ''}` : 'out';
  const accountGen = useRef(0);
  const lastAccount = useRef(account);
  if (lastAccount.current !== account) {
    const wasIn = lastAccount.current.startsWith('ready:');
    const sameAccountKnownLater = wasIn && lastAccount.current === 'ready:' && account.startsWith('ready:');
    lastAccount.current = account;
    if (!sameAccountKnownLater) {
      accountGen.current++;
      drafts.current = new Map();
    }
  }
  const gen = accountGen.current;
  useEffect(() => {
    if (gen === 0) return;
    setActive(HOME);
    setAskClose(null);
    setOpening((o) => ({ n: o.n + 1, intent: null }));
    setFloat(null);
    floatDraft.current = null;
    setMenu(null);
    closeOrigins.current = new Map();
    handOffs.current = new Map();
    setHeld([]);
  }, [gen]);
  // ---- GitHub#442: the floating detail, the default way to open an item ----
  // It belongs to the home tab: it shows over the board on the right, and is drawn only while the home
  // tab is in front (going to a tab and back finds it again — a new opening, its unsent text kept here).
  const [float, setFloat] = useState<{ key: string; n: number; intent: OpenIntent | null } | null>(null);
  const floatSeq = useRef(0);
  /** GitHub#522: bumps on every opening of an item (`openItem`), whichever place it ends up in */
  const [openings, setOpenings] = useState(0);
  const floatRef = useRef(float);
  floatRef.current = float;
  /** what the floating panel holds unsent, and for which item */
  const floatDraft = useRef<{ key: string; draft: TabDraft } | null>(null);
  const closeFloatNow = () => {
    floatDraft.current = null;
    setFloat(null);
    setHeld((h) => (h.some((x) => x.where === 'float') ? h.filter((x) => x.where !== 'float') : h));
  };
  // ---- GitHub#447: a close made in a tab / the floating panel puts it away once GitHub took it ----
  /** the closes started from a detail of this account and not decided yet: operation id → where */
  const closeOrigins = useRef(new Map<string, CloseOrigin>());
  /** GitHub#633: which of those are a hand-over (交给 agent / 托管), and whether the panel held other unsent text when it was accepted */
  const handOffs = useRef(new Map<string, { kind: Exclude<AutoCloseKind, 'close'> }>());
  /** closes / hand-overs that went through while their place held unsent text: the place stayed and says why */
  const [held, setHeld] = useState<Held[]>([]);
  /** GitHub#633: reply draft numbers that went with an accepted hand-over (numbers are never reused: safe for every detail) */
  const [droppedReplies, setDroppedReplies] = useState<number[]>([]);
  const [menu, setMenu] = useState<OpenMenuAt | null>(null);
  /** GitHub#777: the board's 「移到…」, for the right-click menu of a card */
  const moveRef = useRef<BoardMove | null>(null);
  const [leftNote, setLeftNote] = useState<{ note: ResultNote; about?: WriteAction; seq: number } | null>(null);
  /** `keepFocus` (GitHub#467): the keys are being typed into the window's top row, which does not go behind — leave its focus */
  const show = (key: string, intent: OpenIntent | null = null, keepFocus = false) => {
    if (key === frontRef.current && !intent) return;
    // the keyboard leaves whatever the tab going behind had focused
    if (!keepFocus) (document.activeElement as HTMLElement | null)?.blur?.();
    // GitHub#442: the floating panel goes behind with the home tab; coming back is a new opening of it, which
    // must not do its notice's 重试 / 去回复 a second time
    if (key !== HOME) setFloat((f) => (f?.intent ? { ...f, intent: null } : f));
    setActive(key);
    if (key !== HOME) setOpening((o) => ({ n: o.n + 1, intent }));
  };
  /** Open an item's tab (already open: that one). `background`: it does not come to the front. */
  const openTab = async (key: string, o: { background?: boolean; intent?: OpenIntent } = {}) => {
    const ok = await api().openTab(key);
    if (!ok) return;
    // GitHub#442: the item was in the floating panel: it moves into its tab, with what it held unsent
    if (floatRef.current?.key === key) {
      const d = floatDraft.current;
      if (d?.key === key && !drafts.current.has(key)) drafts.current.set(key, d.draft);
      closeFloatNow();
    }
    if (o.background) return;
    setHelp(false);
    show(key, o.intent ?? null);
  };
  /**
   * GitHub#442: open an item. `float` (a plain click, a notification, a notice's 打开 / 重试 / 去回复):
   * the floating panel over the board — or, when the item already has a tab, that tab (one item never
   * has two reply boxes). `front` (⌘ / Ctrl + click): its tab, in front. `back` (the middle button): its
   * tab, behind.
   */
  const openItem = (key: string, how: OpenHow, intent: OpenIntent | null = null) => {
    setMenu(null);
    if (how === 'back') return void openTab(key, { background: true });
    // GitHub#522: every opening in front counts as a look, also of the item shown already (its notifications go again)
    setOpenings((n) => n + 1);
    if (how === 'front' || keysRef.current.includes(key)) return void openTab(key, { intent: intent ?? undefined });
    setHelp(false);
    setPage('board');
    show(HOME);
    if (floatDraft.current?.key !== key) floatDraft.current = null;
    // the item the panel shows already: that opening stays (its unfolded entries, its scroll) — unless a notice asks something of it
    setFloat((cur) => (cur?.key === key && !intent ? cur : { key, n: ++floatSeq.current, intent }));
  };
  /** A click with ⌘ / Ctrl held opens the item's tab in front (GitHub#442); a plain click, the floating panel. */
  const openFromClick = (key: string, intent?: OpenIntent) => {
    const ev = window.event;
    const mod = !intent && ev instanceof MouseEvent && (ev.metaKey || ev.ctrlKey);
    openItem(key, mod ? 'front' : 'float', intent ?? null);
  };
  const openRef = useRef(openItem);
  openRef.current = openItem;
  const itemsRef = useRef(snap?.data.items ?? []);
  itemsRef.current = snap?.data.items ?? [];
  const closeNow = (key: string) => {
    setAskClose(null);
    if (key === FLOAT) return closeFloatNow();
    drafts.current.delete(key);
    setHeld((h) => (h.some((x) => x.where === 'tab' && x.key === key) ? h.filter((x) => !(x.where === 'tab' && x.key === key)) : h));
    // this tab's life ends here: a close it started can no longer put anything away (the snapshot may still list the key a moment)
    for (const [id, o] of closeOrigins.current)
      if (o.where === 'tab' && o.key === key) {
        closeOrigins.current.delete(id);
        handOffs.current.delete(id);
      }
    tabLife.current.delete(key);
    setActive(afterClose(keysRef.current, key, frontRef.current));
    void api().closeTab(key);
  };
  /**
   * GitHub#447: decide every close started from a detail, against the operations as they are now and
   * the place as it is now (`autoCloseVerdict`, the one rule for tabs and the panel). Run on every
   * change of the operations and right after a close was started (its answer may already be in).
   */
  const settleCloses = () => {
    const ops = snapRef.current?.state.ops ?? [];
    for (const [id, o] of [...closeOrigins.current]) {
      const f = floatRef.current;
      const place =
        o.where === 'tab'
          ? { present: keysRef.current.includes(o.key) && tabLife.current.get(o.key) === o.life, dirty: draftDirty(drafts.current.get(o.key)) }
          : { present: f !== null && f.key === o.key && f.n === o.n, dirty: floatDraft.current?.key === o.key && draftDirty(floatDraft.current.draft) };
      // GitHub#633: a hand-over is decided at once, on the same place and the same kept draft as a close — the
      // draft as it is now (the detail may have been left and come back meanwhile, with new text in it), the
      // reply that went with the operation already taken out of it (`dropSentReply`); a close waits for GitHub (GitHub#447)
      const h = handOffs.current.get(id);
      const v = h ? handOffCloseVerdict(place) : autoCloseVerdict(ops.find((r) => r.id === id), place);
      if (v === 'wait') continue;
      closeOrigins.current.delete(id);
      handOffs.current.delete(id);
      const kind: AutoCloseKind = h ? h.kind : 'close';
      if (v === 'close') {
        if (o.where === 'tab') closeNow(o.key);
        else closeFloatNow();
      } else if (v === 'hold') setHeld((hs) => [...hs.filter((x) => x.id !== id), { id, kind, ...o }]);
    }
  };
  const settleRef = useRef(settleCloses);
  settleRef.current = settleCloses;
  const ops = snap?.state.ops;
  useEffect(() => {
    settleRef.current();
  }, [ops]);
  /** GitHub#633: the place's kept draft, if it still holds the reply draft numbered `ver`, loses that reply */
  const dropSentReply = (o: CloseOrigin, ver: number) => {
    // the rule is replyLeftAfterHandOff's: by the draft number only, never by the words
    const clear = (d: TabDraft): TabDraft => {
      const left = replyLeftAfterHandOff(ver, { n: d.replyVer ?? -1, text: d.reply });
      return left === d.reply ? d : { ...d, reply: left, replyFromOp: null, replyVer: undefined };
    };
    let dropped = false;
    if (o.where === 'tab') {
      const d = drafts.current.get(o.key);
      if (d && tabLife.current.get(o.key) === o.life) {
        const c = clear(d);
        dropped = c !== d;
        drafts.current.set(o.key, c);
      }
    } else {
      const f = floatRef.current;
      const d = floatDraft.current;
      if (f && f.key === o.key && f.n === o.n && d && d.key === o.key) {
        const c = clear(d.draft);
        dropped = c !== d.draft;
        floatDraft.current = { key: d.key, draft: c };
      }
    }
    // a detail mounted again from that draft before the client answered still shows the words: it drops them too
    if (dropped) setDroppedReplies((v) => [...v.slice(-19), ver]);
  };
  /** a detail of this account (`g`) started a close — or (GitHub#633) a hand-over, `handOff` — from `o` */
  const closeStarted = (g: number, o: CloseOrigin) => (id: string, handOff?: HandOffStart) => {
    if (accountGen.current !== g) return;
    closeOrigins.current.set(id, o);
    if (handOff) {
      handOffs.current.set(id, { kind: handOff.kind });
      // GitHub#633: the reply text that went with it lives in the operation now. The place's kept draft (the
      // detail may have gone before the client answered: another tab in front, the panel hidden behind one)
      // drops it — only that draft, by its number; later text, even the same words, is another draft and stays
      if (handOff.sentVer !== null) dropSentReply(o, handOff.sentVer);
    }
    settleRef.current();
  };
  /** The tab's ×, the middle button, ⌘W: text that was not sent is never dropped without asking. */
  const closeTab = (key: string) => {
    // GitHub#442: ⌘W on the home tab puts the floating panel away, asking first when it holds unsent text
    if (key === FLOAT) {
      if (draftDirty(floatDraft.current?.draft)) setAskClose(FLOAT);
      else closeFloatNow();
      return;
    }
    if (draftDirty(drafts.current.get(key))) {
      show(key);
      setAskClose(key);
    } else closeNow(key);
  };
  // a clicked notification (GitHub#169), a new issue just created: that item, the way a click opens it (GitHub#442)
  const focus = snap?.state.focus ?? null;
  useEffect(() => {
    if (!focus) return;
    setPage('board');
    openItem(focus.key, 'float');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.seq]);
  // the middle button on anything that opens an item: its tab, in the background
  useEffect(() => {
    const aux = (e: MouseEvent) => {
      if (e.button !== 1 || !(e.target instanceof Element)) return;
      const opener = e.target.closest(`[${OPENS_ITEM}]`);
      const key = opener?.closest<HTMLElement>('[data-key]')?.dataset.key;
      if (!key) return;
      e.preventDefault();
      openRef.current(key, 'back');
    };
    // GitHub#442: a right click on anything that opens an item: what can be done with it
    const menuAt = (e: MouseEvent) => {
      if (!(e.target instanceof Element)) return;
      const opener = e.target.closest(`[${OPENS_ITEM}]`);
      const key = opener?.closest<HTMLElement>('[data-key]')?.dataset.key;
      if (!key) return;
      const url = itemsRef.current.find((i) => i.key === key)?.url;
      // a box of the graph that is no item of the board (only its number is known): nothing to offer
      if (!url) return;
      e.preventDefault();
      setMenu({ key, url, x: e.clientX, y: e.clientY });
    };
    window.addEventListener('auxclick', aux);
    window.addEventListener('contextmenu', menuAt);
    return () => {
      window.removeEventListener('auxclick', aux);
      window.removeEventListener('contextmenu', menuAt);
    };
  }, []);
  // the shell's "close" key (macOS: the menu's ⌘W): the tab in front, or — none in front — the window, as before
  const closeReq = snap ? snap.state.closeTabReq : null;
  const closeSeen = useRef<number | null>(null);
  useEffect(() => {
    if (closeReq === null) return;
    const first = closeSeen.current === null;
    const changed = closeSeen.current !== closeReq;
    closeSeen.current = closeReq;
    if (first || !changed) return;
    if (frontRef.current !== HOME) closeTab(frontRef.current);
    else if (floatRef.current && pageRef.current === 'board') closeTab(FLOAT);
    else void Promise.resolve(api().closeWindow()).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeReq]);

  // Keyboard shortcuts (GitHub#192). They live here, the layer that stays mounted on every page:
  // the board is unmounted while Settings (or the app-kind page) is up. Shortcuts that need the
  // board go back to it first and hand it a request, taken once (like a clicked notification).
  const signedIn = snap?.state.phase === 'ready';
  const keysOn = signedIn;
  // GitHub#369: the settings page has its own Esc (back to the board), only while it is the page showing
  const onSettings = signedIn && !help && page === 'settings' && front === HOME;
  // GitHub#487: the keys changed on this machine, for every key decision and tooltip drawn below
  setCustomKeys(snap?.state.shortcutKeys as CustomKeys | undefined);
  // GitHub#834: the zoom keys, where the shell says the window takes them (not said: no — the menu, or none, does)
  useKeyboard(keysOn, onSettings ? 'settings' : 'board', snap?.state.capabilities?.zoomKeys === true);
  const [keysHelp, setKeysHelp] = useState(false);
  const [boardReq, setBoardReq] = useState<BoardRequest | null>(null);
  const reqSeq = useRef(0);
  const toBoard = (kind: BoardRequest['kind'], draft?: CreateJob['draft']) => {
    setHelp(false);
    show(HOME);
    setPage('board');
    setBoardReq({ kind, seq: ++reqSeq.current, ...(draft ? { draft } : {}) });
  };
  // GitHub#813: `slice` also picks the table's group in the same step (收件箱 / 最近完成, or null = 全部), so no other group flashes by
  const toLayout = (layout: Layout, slice?: string | null) => {
    setHelp(false);
    show(HOME);
    setPage('board');
    void api().setView(slice === undefined ? { layout } : { layout, table: { slice } });
  };
  useShortcuts({
    search: () => toBoard('search'),
    newIssue: () => toBoard('newIssue'),
    // GitHub#372: the layout buttons' own action (the choice is kept like a click), on the board page
    viewBoard: () => toLayout('board'),
    viewTable: () => toLayout('table'),
    viewGraph: () => toLayout('graph'),
    // GitHub#813: the table's 收件箱 / 最近完成 / 全部 buttons' own action — always go there (no "click again to go back")
    viewInbox: () => toLayout('table', SLICE_INBOX),
    viewDone: () => toLayout('table', SLICE_DONE),
    viewAll: () => toLayout('table', null),
    // also while a round runs: starts over, like the button (GitHub#217)
    sync: () => void api().restartSync(),
    settings: () => {
      setHelp(false);
      show(HOME);
      setPage('settings');
    },
    help: () => setKeysHelp(true),
    // GitHub#397. With no tab in front the key is not ours (macOS: the shell closes the window, see above) —
    // unless the floating panel is open over the board: then it goes (GitHub#442).
    closeTab: () => {
      if (front !== HOME) return void closeTab(front);
      if (float && page === 'board') return void closeTab(FLOAT);
      return false;
    },
    // GitHub#442: ⌘N, as in a browser (首页 counts as 1, ⌘9 = the last tab); GitHub#813: only ⌘4 … ⌘9 now
    tabAt: (spec) => {
      const to = tabAt(tabKeys, Number(spec.key));
      if (to === null || !tabKeys.length) return false;
      show(to);
    },
    nextTab: () => {
      if (!tabKeys.length) return false;
      show(stepTab(tabKeys, front, 1));
    },
    prevTab: () => {
      if (!tabKeys.length) return false;
      show(stepTab(tabKeys, front, -1));
    },
    // GitHub#502: find text on the page — never the board's search box; ⌘G / ⇧⌘G only while the bar is open
    find: () => openFind(),
    findNext: () => stepFind(1),
    findPrev: () => stepFind(-1),
  });

  const [query, setQuery] = useQuery(snap?.state.view.query ?? '');
  // GitHub#404: the search from before a view-bar number was clicked (kept here: the board unmounts on the settings page)
  const tallySaved = useRef<string | null>(null);
  // GitHub#464: the view-bar number last clicked — tells two numbers with one click text apart (state: a switch
  // between them leaves the box as it is, and the lit number and its "显示已关闭" switch must still follow)
  const [tallyPick, setTallyPick] = useState<string | null>(null);
  const parsed = useMemo(() => parseFilter(query), [query]);
  const sync = snap?.state.sync;
  const notifyProblem = snap?.state.notifyProblem ?? null;
  const current = useMemo(() => (sync ? { ...warningIds(sync, parsed), ...notifyWarningIds(notifyProblem) } : null), [sync, parsed, notifyProblem]);
  const [closed, setClosed] = useState<Dismissed>({});
  // reconciled on every render, whichever page is showing; nothing is judged before the first snapshot
  const live = current ? reconcile(closed, current) : closed;
  if (live !== closed) setClosed(live);
  const warn: BoardWarnings = {
    shown: (kind) => current !== null && isShown(kind, current, live),
    close: (kind) => {
      if (current) setClosed((d) => dismiss(d, current, kind));
    },
  };

  const ready = snap?.state.phase === 'ready' && !help;
  // GitHub#777: the narrow (phone) layout — the window's width alone decides (src/shared/layout.ts)
  const narrow = useWindowNarrow();
  /** 收件箱's 待我处理 number, as the board last counted it (it unmounts on the settings page: the last count stays) */
  const [inboxCount, setInboxCount] = useState<number | null>(null);
  // GitHub#777: a start in the narrow layout opens on 收件箱 — once a run, never when the window is narrowed later
  const homeTaken = useRef(false);
  useEffect(() => {
    if (!ready || homeTaken.current) return;
    homeTaken.current = true;
    const v = snapRef.current?.state.view;
    const patch = narrow && v ? narrowView('inbox', v) : null;
    if (patch) void Promise.resolve(api().setView(patch)).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  const place: NarrowPlace | null = snap ? narrowPlace(snap.state.view, page === 'settings') : null;
  const pickPlace = (to: NarrowPlace) => {
    setHelp(false);
    show(HOME);
    if (to === 'settings') return setPage('settings');
    setPage('board');
    const patch = snap ? narrowView(to, snap.state.view) : null;
    if (patch) void Promise.resolve(api().setView(patch)).catch(() => undefined);
  };
  // GitHub#467: the window's one top row; the board draws its tools into it (`tools`)
  const frame = useWindowFrame();
  const [tools, setTools] = useState<HTMLDivElement | null>(null);
  // the find bar belongs to the signed-in pages: leaving them (sign-out, the app-kind page) closes it
  useEffect(() => {
    if (!ready) closeFind();
  }, [ready]);
  // GitHub#522: the item whose detail is in front (a detail tab, or the floating panel over the board) — told
  // on every opening, also of the item shown already: the controller takes back its notifications
  const shownKey = !ready ? null : front !== HOME ? front : page === 'board' && float ? float.key : null;
  const shownOpening = shownKey === null ? '' : `${front !== HOME ? `tab:${front}` : `float:${float?.n}`}:${openings}`;
  useEffect(() => {
    void api()
      .showingItem(shownKey)
      .catch(() => {});
  }, [shownKey, shownOpening]);
  return (
    <NarrowContext.Provider value={narrow}>
    <div data-testid="app-root" className="app" data-phase={snap?.state.phase ?? 'loading'} data-layout={narrow ? 'narrow' : 'wide'} data-detail={shownKey === null ? 'no' : 'yes'}>
      {/* GitHub#467: one top row for the whole window (on macOS it is the title bar). The tabs show in it
          only once a tab is open; the last one closed, they go (GitHub#442). Signed out, starting, or on the
          app-kind page: only the empty row the window is moved by, and only where the row is the title bar. */}
      {ready ? (
        <TopBar
          frame={frame}
          onTools={setTools}
          tabs={
            narrow && place ? (
              // GitHub#777: no tab strip in the narrow layout (a detail opens over the whole window); the page's name instead
              <span className="topbar-name narrow-title" data-testid="narrow-title">
                {front !== HOME || (page === 'board' && float) ? t('详情') : narrowTitle(place, snap!.state.view.layout)}
              </span>
            ) : tabs.length > 0 ? (
              <TabBar
                tabs={tabs}
                active={front}
                labels={(repo: string) => {
                  const hb = handBackFor(snap!.state, repo);
                  return { human: hb.human, doing: hb.running, blocked: hb.blocked };
                }}
                onPick={(key) => show(key)}
                onClose={closeTab}
                onMove={(key, to) => void api().moveTab(key, to)}
              />
            ) : null
          }
        />
      ) : (
        frame.overlay && <TopBar frame={frame} tabs={null} plain />
      )}
      {/* GitHub#488: every result the controller holds (closes, merges, 托管, 交给 agent, 等前置, new issues,
          changes not saved) is said here once, above every page — never also in a detail or above the board */}
      {ready && <NoticeArea state={snap!.state} data={snap!.data} open={openItem} onDraft={(d) => toBoard('newIssue', d)} />}
      {!snap || snap.state.phase === 'loading' ? (
        <div className="center muted">{t('正在启动…')}</div>
      ) : help ? (
        <AppKindHelp onBack={() => setHelp(false)} />
      ) : snap.state.phase === 'login' ? (
        <LoginView state={snap.state} onHelp={openHelp} />
      ) : (
        <div className="tab-pages">
          {/* the home tab stays mounted behind a detail tab: its scroll position and its search are kept */}
          <div className="tab-page" data-testid="tab-page-home" data-front={front === HOME ? 'yes' : 'no'} aria-hidden={front !== HOME}>
            {page === 'settings' ? (
              <SettingsView state={snap.state} data={snap.data} onBack={() => setPage('board')} onHelp={openHelp} intent={intent} onIntentTaken={() => setIntent(null)} />
            ) : (
              <BoardView
                state={snap.state}
                data={snap.data}
                query={query}
                setQuery={setQuery}
                parsed={parsed}
                warn={warn}
                onOpen={openFromClick}
                detailKey={front === HOME ? null : front}
                floatKey={front === HOME && float ? float.key : null}
                floatOpening={front === HOME && float ? float.n : null}
                floatPanel={
                  front === HOME && float ? (
                    <DetailPanel
                      itemKey={float.key}
                      state={snap.state}
                      data={snap.data}
                      float={{ onClose: closeFloatNow, onOpenTab: () => void openTab(float.key) }}
                      onHome={closeFloatNow}
                      onLeftBehind={(note, about) => setLeftNote((cur) => ({ note, about, seq: (cur?.seq ?? 0) + 1 }))}
                      intent={float.intent}
                      onCloseStarted={closeStarted(gen, { where: 'float', key: float.key, n: float.n })}
                      autoCloseHeld={heldFor(held, { where: 'float', key: float.key, n: float.n }, setHeld)}
                      droppedReplies={droppedReplies}
                      key={`${gen}:float:${float.key}:${float.n}`}
                      draft={floatDraft.current?.key === float.key ? floatDraft.current.draft : null}
                      onDraft={(d) => {
                        if (accountGen.current === gen) floatDraft.current = { key: float.key, draft: d };
                      }}
                    />
                  ) : null
                }
                leftNote={leftNote}
                request={boardReq}
                onRequestTaken={() => setBoardReq(null)}
                onSettings={(what) => {
                  setIntent(what ? { what, seq: ++intentSeq.current } : null);
                  setPage('settings');
                }}
                onKeysHelp={() => setKeysHelp(true)}
                tallySaved={tallySaved}
                tools={tools}
                onFront={(keepFocus) => show(HOME, null, keepFocus)}
                tallyPick={tallyPick}
                onTallyPick={setTallyPick}
                onInboxCount={setInboxCount}
                moveRef={moveRef}
              />
            )}
          </div>
          {front !== HOME && (
            <div className="tab-page" data-testid="tab-page-detail" data-front="yes">
              <DetailPanel
                itemKey={front}
                state={snap.state}
                data={snap.data}
                onHome={() => show(HOME)}
                onLeftBehind={(note, about) => setLeftNote((cur) => ({ note, about, seq: (cur?.seq ?? 0) + 1 }))}
                intent={opening.intent}
                onCloseStarted={closeStarted(gen, { where: 'tab', key: front, life: lifeOf(front) })}
                autoCloseHeld={heldFor(held, { where: 'tab', key: front, life: lifeOf(front) }, setHeld)}
                droppedReplies={droppedReplies}
                key={`${gen}:${front}:${opening.n}`}
                draft={drafts.current.get(front) ?? null}
                onDraft={(d) => {
                  if (accountGen.current === gen) drafts.current.set(front, d);
                }}
              />
            </div>
          )}
        </div>
      )}
      {askClose === FLOAT && float && (
        <ConfirmDialog title={t('收起这个面板？')} confirmLabel={t('收起，不要这些文字')} danger onCancel={() => setAskClose(null)} onConfirm={() => closeNow(FLOAT)}>
          <p data-testid="tab-close-question">{t('面板里还有没发出的文字（回复、正在编辑的评论或标题）。收起后这些文字就没有了。')}</p>
        </ConfirmDialog>
      )}
      {menu && (
        <OpenMenu
          at={menu}
          onPick={(how) => openItem(menu.key, how)}
          onWeb={() => {
            setMenu(null);
            void Promise.resolve(api().openExternal(menu.url)).catch(() => undefined);
          }}
          onMove={
            front === HOME && page === 'board' && moveRef.current?.can(menu.key)
              ? () => {
                  setMenu(null);
                  moveRef.current?.start(menu.key);
                }
              : undefined
          }
          onClose={() => setMenu(null)}
        />
      )}
      {askClose && tabKeys.includes(askClose) && (
        <ConfirmDialog title={t('关掉这个标签页？')} confirmLabel={t('关掉，不要这些文字')} danger onCancel={() => setAskClose(null)} onConfirm={() => closeNow(askClose)}>
          <p data-testid="tab-close-question">{t('这个标签页里还有没发出的文字（回复、正在编辑的评论或标题）。关掉后这些文字就没有了。')}</p>
        </ConfirmDialog>
      )}
      {/* GitHub#777: the narrow layout's bottom bar; a detail (a tab, or the panel over the board) covers it */}
      {ready && narrow && place && front === HOME && !(page === 'board' && float) && <NarrowNav place={place} inboxCount={inboxCount} onPick={pickPlace} />}
      {ready && <FindBar />}
      {keysOn && keysHelp && (
        <ShortcutHelp
          onClose={() => setKeysHelp(false)}
          onEdit={() => {
            setKeysHelp(false);
            setHelp(false);
            show(HOME);
            setIntent({ what: 'keys', seq: ++intentSeq.current });
            setPage('settings');
          }}
        />
      )}
    </div>
    </NarrowContext.Provider>
  );
}

/** GitHub#447: the "kept because of unsent text" line of a place, if it has one; its × removes it */
function heldFor(held: Held[], o: CloseOrigin, setHeld: (f: (h: Held[]) => Held[]) => void): { onDismiss: () => void; kind: AutoCloseKind } | null {
  const same = (x: CloseOrigin) => x.where === o.where && x.key === o.key && (x.where === 'tab' ? o.where === 'tab' && x.life === o.life : o.where === 'float' && x.n === o.n);
  const last = [...held].reverse().find(same);
  if (!last) return null;
  return { onDismiss: () => setHeld((h) => h.filter((x) => !same(x))), kind: last.kind };
}
