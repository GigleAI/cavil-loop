import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// GitHub#967: a Linux dev box lays the UI tests out with the test machine's font, not its own, so a test
// does not pass here and fail every night. Not on CI (that is the test machine), not for the pictures
// people look at (the guide's and the App Store's); a FONTCONFIG_FILE already set wins.
const pictures = process.env.CAVIL_DOC_SHOTS === '1' || process.env.CAVIL_STORE_SHOTS === '1';
if (process.platform === 'linux' && !process.env.CI && !pictures) {
  process.env.FONTCONFIG_FILE ??= fileURLToPath(new URL('./test/e2e/ci-fonts.conf', import.meta.url));
}

export default defineConfig({
  testDir: 'test/e2e',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  outputDir: 'test-results/playwright',
  globalSetup: './test/e2e/global-setup.ts',
});
