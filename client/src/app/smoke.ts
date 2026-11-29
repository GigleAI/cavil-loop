// GitHub#778: the simulator check of the iPhone / iPad app (scripts/ios-sim-check.sh). The shell
// started with `--smoke-test=signin:<owner/repo>` in test mode (a loopback fake GitHub only — the
// shell refuses it otherwise) asks the window to go through what a person does on first use, with
// the same controller calls the views make: sign in (the device flow; the check approves it on the
// fake), add a source, read it, open 收件箱. The window then reports one line to the shell, which
// prints it and quits.
//
// A second start with the same flow finds the sign-in kept — the credential came back from the
// system's keychain — and says so (`signin=kept`); the first one says `signin=fresh`.
//
// `probe` reads the page (the views mounted by main.tsx); the unit test gives its own.

import type { Controller } from './controller';
import { SLICE_INBOX } from '../data/inbox';

export interface SmokeResult {
  ok: boolean;
  detail: string;
}

export interface PageProbe {
  /** the layout the page is in (`data-layout` of the app root), null when it is not mounted */
  layout(): 'narrow' | 'wide' | null;
  /** 收件箱 is what the page shows now */
  inboxShown(): boolean;
}

export interface SmokeOptions {
  timeoutMs?: number;
  /** ms between two looks at the state */
  stepMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** `owner/repo` the flow adds, from the shell's argument; null when it is not one */
export function smokeSource(arg: string): string | null {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(arg) ? arg : null;
}

export async function signInFlow(c: Controller, source: string, probe: PageProbe, o: SmokeOptions = {}): Promise<SmokeResult> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? (() => Date.now());
  const until = now() + (o.timeoutMs ?? 120_000);
  const steps: string[] = [];
  const wait = async (what: string, ok: () => boolean): Promise<boolean> => {
    while (!ok()) {
      if (now() > until) {
        steps.push(`timed out waiting for ${what}`);
        return false;
      }
      await sleep(o.stepMs ?? 200);
    }
    return true;
  };
  const fail = (): SmokeResult => ({ ok: false, detail: steps.join('; ') });
  const s = () => c.getState();

  if (!(await wait('the start', () => s().phase !== 'loading'))) return fail();
  const kept = s().phase === 'ready';
  // why the start asked for a sign-in (a credential that could not be read says so here); told at the end
  const why = kept ? null : s().loginReason;
  steps.push(`signin=${kept ? 'kept' : 'fresh'}`);
  if (!kept) {
    // not awaited: it ends only when the sign-in does; the waits below have the time limit
    void c.startLogin().catch(() => undefined);
    if (!(await wait('the sign-in code', () => s().login.status === 'waiting' || s().phase === 'ready'))) return fail();
    if (!(await wait('the sign-in', () => s().phase === 'ready'))) return fail();
  }
  // a profile that already has sources (a kept one) reads those
  if (s().sources.length === 0) {
    const added = c.addSource(source);
    if (!added.ok) {
      steps.push(`adding ${source} failed: ${added.error ?? ''}`);
      return fail();
    }
  }
  if (!(await wait('the first read', () => c.getBoardData().items.length > 0))) return fail();
  steps.push(`items=${c.getBoardData().items.length}`);
  c.setView({ layout: 'table', table: { slice: SLICE_INBOX } });
  if (!(await wait('the inbox on the page', () => probe.inboxShown()))) return fail();
  steps.push(`inbox shown, layout=${probe.layout() ?? 'none'}`);
  if (why) steps.push(`login-reason=${why}`);
  return { ok: true, detail: steps.join('; ') };
}

/** The page main.tsx mounted, as the flow reads it. */
export const pageProbe: PageProbe = {
  layout() {
    const v = document.querySelector('[data-testid="app-root"]')?.getAttribute('data-layout');
    return v === 'narrow' || v === 'wide' ? v : null;
  },
  inboxShown() {
    // narrow: the bottom bar's 收件箱 is the page in front; wide: the table's 收件箱 slice is on
    return Boolean(document.querySelector('[data-testid="narrow-nav-inbox"][aria-current="page"], [data-testid="slice-inbox"].on'));
  },
};
