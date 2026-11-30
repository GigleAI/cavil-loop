import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Controller } from '../app/controller';
import { localApi } from '../app/localApi';
import { pageProbe, signInFlow, smokeSource } from '../app/smoke';
import { applyTheme } from './colors';
import type { Backend, BackendInit } from '../backend/backend';
import type { Desktop } from '../app/desktop';
import './styles.css';

// The app logic runs here, in the window; the back end (Rust) holds the
// credential. Test builds (CAVIL_TEST_BRIDGE) reach the same back end through
// a loopback bridge instead of Tauri's IPC — that code is not in the app.
declare const CAVIL_TEST_BRIDGE: boolean;

async function boot() {
  let backend: Backend;
  let desktop: Desktop;
  let mounted: (detail: string) => Promise<boolean | { flow: 'signin'; source: string }>;
  let smokeDone: (ok: boolean, detail: string) => Promise<void> = async () => {};
  if (CAVIL_TEST_BRIDGE) {
    const bridge = await import('../backend/testBridge');
    backend = bridge.bridgeBackend();
    desktop = bridge.bridgeDesktop();
    mounted = async () => false;
  } else {
    const tauri = await import('../backend/tauri');
    backend = tauri.tauriBackend;
    desktop = tauri.tauriDesktop;
    mounted = tauri.mounted;
    smokeDone = tauri.smokeDone;
  }
  const init = await backend.call<BackendInit>('init');
  // The sync beat comes from the shell (src-tauri/src/desktop.rs), not from a timer in this window:
  // a hidden window's timers are slowed down by the web engine, the shell's are not (GitHub#169).
  // UI-test builds get their beats from the test, so no round fires by itself during a test.
  const controller = new Controller({ backend, endpoints: init.endpoints, desktop }, init);
  window.cavil = localApi(controller, backend);
  // GitHub#516: light / dark is marked on the page before the first screen, and follows every change
  applyTheme(controller.getState().theme);
  controller.onChange(() => applyTheme(controller.getState().theme));
  createRoot(document.getElementById('root')!).render(<App />);
  // the packaged-app smoke test: the views mounted and the back end answered through IPC
  for (let i = 0; i < 100 && !document.querySelector('[data-testid="app-root"]'); i++) await new Promise((r) => setTimeout(r, 100));
  const rootUp = Boolean(document.querySelector('[data-testid="app-root"]'));
  const smoke = await mounted(`${rootUp ? 'mounted' : 'NOT mounted'}; back end answered (${Object.keys(init.settings).length} settings, persistent=${init.persistent})`);
  if (smoke === true) return;
  // GitHub#778: the simulator check — the app starts as usual, then goes through a first use (src/app/smoke.ts)
  const flow = typeof smoke === 'object' && smoke?.flow === 'signin' ? smokeSource(smoke.source) : null;
  if (typeof smoke === 'object' && !flow) void smokeDone(false, `not a source: ${String(smoke?.source)}`);
  void controller.runDesktopEvents();
  // GitHub#733: the window watches its own syncing (a beat that stopped coming, a round that stopped
  // moving). Not in UI-test builds by default: there the test gives every beat, and nothing may start by itself.
  // A UI test that is about the watch asks for it (test/e2e/bridge.ts `watch`).
  if (!CAVIL_TEST_BRIDGE || (globalThis as any).__cavilWatch === true) controller.startWatch();
  await controller.start();
  if (flow) {
    const r = await signInFlow(controller, flow, pageProbe).catch((e: unknown) => ({ ok: false, detail: `the flow threw: ${String(e)}` }));
    await smokeDone(r.ok, r.detail);
  }
}

void boot();
