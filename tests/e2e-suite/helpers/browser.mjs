import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

const WINDOWS_BROWSER_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

export function isBrowserRequired() {
  return (
    process.env.E2E_REQUIRE_BROWSER === '1' ||
    process.env.REQUIRE_BROWSER === '1' ||
    process.argv.includes('--require-browser')
  );
}

/**
 * Dynamically resolves playwright or playwright-core from d:\virtula war\node_modules.
 * Never imports playwright statically at top-level so API tiers run without node_modules.
 */
export function loadPlaywrightPackage() {
  const pkgAnchor = path.join(REPO_ROOT, 'package.json');
  const req = fs.existsSync(pkgAnchor)
    ? createRequire(pkgAnchor)
    : createRequire(import.meta.url);

  for (const modName of ['playwright', 'playwright-core']) {
    try {
      const mod = req(modName);
      if (mod && mod.chromium) {
        return { playwright: mod, packageName: modName };
      }
    } catch {
      // Try next candidate
    }
    const directPath = path.join(REPO_ROOT, 'node_modules', modName);
    if (fs.existsSync(directPath)) {
      try {
        const mod = req(directPath);
        if (mod && mod.chromium) {
          return { playwright: mod, packageName: modName };
        }
      } catch {
        // Ignore
      }
    }
  }
  return null;
}

export function findBrowserExecutable() {
  const envPath = process.env.E2E_BROWSER_PATH;
  if (envPath && envPath.trim().length > 0) {
    if (fs.existsSync(envPath.trim())) {
      return envPath.trim();
    }
  }
  for (const candidate of WINDOWS_BROWSER_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Launches headless Chromium using Playwright's bundled binary or system Chrome/Edge fallback.
 * When unavailable: fails loudly if --require-browser / E2E_REQUIRE_BROWSER=1 / REQUIRE_BROWSER=1,
 * otherwise skips via t.skip(...) and returns null.
 */
export async function requireBrowserOrSkip(t) {
  const required = isBrowserRequired();
  const loaded = loadPlaywrightPackage();

  if (!loaded) {
    const msg =
      `Playwright ('playwright' or 'playwright-core') is not installed in "${REPO_ROOT}\\node_modules". ` +
      `Install Playwright or run without --require-browser to skip browser tests.`;
    if (required) {
      assert.fail(msg);
    }
    t.skip(msg);
    return null;
  }

  const { chromium } = loaded.playwright;
  const envExecutable = process.env.E2E_BROWSER_PATH?.trim();
  const launchErrors = [];

  // 1. Explicit E2E_BROWSER_PATH if provided
  if (envExecutable) {
    try {
      const browser = await chromium.launch({ headless: true, executablePath: envExecutable });
      return {
        browser,
        browserInfo: `${loaded.packageName} (${envExecutable})`,
        cleanup: async () => {
          await browser.close().catch(() => {});
        },
      };
    } catch (err) {
      launchErrors.push(`E2E_BROWSER_PATH=${envExecutable}: ${err.message}`);
    }
  }

  // 2. Playwright bundled Chromium
  try {
    const browser = await chromium.launch({ headless: true });
    return {
      browser,
      browserInfo: `${loaded.packageName} (bundled chromium)`,
      cleanup: async () => {
        await browser.close().catch(() => {});
      },
    };
  } catch (err) {
    launchErrors.push(`bundled chromium: ${err.message}`);
  }

  // 3. System Chrome / Edge fallback
  for (const candidate of WINDOWS_BROWSER_CANDIDATES) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const browser = await chromium.launch({ headless: true, executablePath: candidate });
      return {
        browser,
        browserInfo: `${loaded.packageName} (${candidate})`,
        cleanup: async () => {
          await browser.close().catch(() => {});
        },
      };
    } catch (err) {
      launchErrors.push(`${candidate}: ${err.message}`);
    }
  }

  const failMsg = `Unable to launch Chromium/Chrome/Edge for Playwright. Attempts: ${launchErrors.join(' | ')}`;
  if (required) {
    assert.fail(failMsg);
  }
  t.skip(failMsg);
  return null;
}

/**
 * Opens an isolated browser context & page with pageerror, console.error, requestfailed,
 * and HTTP error telemetry collectors + layout/a11y helpers.
 */
export async function openTrackedPage(
  browser,
  {
    viewport = { width: 1440, height: 900 },
    allowedApiErrorPaths = [],
    allowedErrorUrls = [],
  } = {},
) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();

  const telemetry = {
    pageErrors: [],
    consoleErrors: [],
    requestFailed: [],
    serverErrors: [],
    unexpectedApiErrors: [],
    httpErrors: [],
  };

  const isAllowedErrorUrl = (url) => {
    if (allowedErrorUrls.some((pattern) => url.includes(pattern))) return true;
    if (allowedApiErrorPaths.some((p) => url.includes(p))) return true;
    return false;
  };

  page.on('pageerror', (err) => {
    telemetry.pageErrors.push(err?.message || String(err));
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore browser's generic network 404 log only when URL was explicitly allowed
      if (
        allowedApiErrorPaths.length > 0 &&
        /status of 404/i.test(text)
      ) {
        return;
      }
      telemetry.consoleErrors.push(text);
    }
  });

  page.on('requestfailed', (req) => {
    const url = req.url();
    const errorText = req.failure()?.errorText || 'requestfailed';
    // Ignore benign aborted navigations caused by immediate route redirects
    if (errorText.includes('ERR_ABORTED')) return;
    telemetry.requestFailed.push({ url, errorText });
  });

  page.on('response', (res) => {
    const status = res.status();
    const url = res.url();
    if (status >= 500) {
      const entry = { status, url };
      telemetry.serverErrors.push(entry);
      telemetry.httpErrors.push(entry);
    } else if (status >= 400 && url.includes('/api/') && !isAllowedErrorUrl(url)) {
      const entry = { status, url };
      telemetry.unexpectedApiErrors.push(entry);
      telemetry.httpErrors.push(entry);
    }
  });

  async function assertNoHorizontalOverflow(label = 'viewport') {
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.ok(
      metrics.scrollWidth <= metrics.innerWidth,
      `Horizontal overflow on ${label}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
    );
    return metrics;
  }

  function assertCleanTelemetry(label = 'browser session') {
    assert.deepEqual(
      telemetry.pageErrors,
      [],
      `Expected 0 pageerror events in ${label}, got: ${JSON.stringify(telemetry.pageErrors)}`,
    );
    assert.deepEqual(
      telemetry.consoleErrors,
      [],
      `Expected 0 console.error events in ${label}, got: ${JSON.stringify(telemetry.consoleErrors)}`,
    );
    assert.deepEqual(
      telemetry.requestFailed,
      [],
      `Expected 0 failed requests in ${label}, got: ${JSON.stringify(telemetry.requestFailed)}`,
    );
    assert.deepEqual(
      telemetry.httpErrors,
      [],
      `Expected 0 unexpected HTTP >=500 or /api/ >=400 responses in ${label}, got: ${JSON.stringify(telemetry.httpErrors)}`,
    );
  }

  async function waitForAppReady() {
    await page.waitForLoadState('domcontentloaded');
    await page.waitForSelector('main, [role="main"]', { timeout: 10000 });
    await page.waitForFunction(
      () => {
        const text = document.body?.innerText || '';
        return text.trim().length > 80;
      },
      { timeout: 15000 },
    );
  }

  async function close() {
    await context.close().catch(() => {});
  }

  return {
    context,
    page,
    telemetry,
    assertNoHorizontalOverflow,
    assertCleanTelemetry,
    waitForAppReady,
    close,
  };
}

/**
 * Finds the first visible locator among multiple resilient candidates.
 */
export async function firstVisible(page, locators, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const loc of locators) {
      const count = await loc.count().catch(() => 0);
      if (count > 0) {
        const first = loc.first();
        if (await first.isVisible().catch(() => false)) {
          return first;
        }
      }
    }
    await page.waitForTimeout(100);
  }
  return null;
}

/**
 * Collects accessible landmark & form label diagnostics on the active page.
 */
export async function inspectAccessibilityStructure(page) {
  return page.evaluate(() => {
    const hasMain = Boolean(document.querySelector('main, [role="main"]'));
    const hasHeader = Boolean(document.querySelector('header, [role="banner"]'));
    const skipLinks = Array.from(document.querySelectorAll('a[href^="#"]')).map((a) => ({
      href: a.getAttribute('href'),
      text: (a.textContent || '').trim(),
    }));

    const controls = Array.from(document.querySelectorAll('input, select, textarea')).filter(
      (el) => el.getAttribute('type') !== 'hidden',
    );
    const unlabeledControls = [];
    for (const el of controls) {
      const id = el.getAttribute('id');
      const hasExplicitLabel = id ? Boolean(document.querySelector(`label[for="${CSS.escape(id)}"]`)) : false;
      const hasWrappingLabel = Boolean(el.closest('label'));
      const hasAriaLabel = Boolean(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby'));
      if (!hasExplicitLabel && !hasWrappingLabel && !hasAriaLabel) {
        unlabeledControls.push({
          tag: el.tagName,
          type: el.getAttribute('type'),
          name: el.getAttribute('name'),
        });
      }
    }

    return {
      hasMain,
      hasHeader,
      skipLinks,
      controlCount: controls.length,
      unlabeledControls,
    };
  });
}
