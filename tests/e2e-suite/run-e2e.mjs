import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getRunId } from './helpers/fixtures.mjs';
import { getBaseUrl } from './helpers/httpClient.mjs';
import { ensureServerReady } from './helpers/serverManager.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TIER_FILES = {
  1: path.join(__dirname, 'tier1-features.test.mjs'),
  2: path.join(__dirname, 'tier2-boundaries.test.mjs'),
  3: path.join(__dirname, 'tier3-pairwise.test.mjs'),
  4: path.join(__dirname, 'tier4-scenarios.test.mjs'),
};

function printUsage() {
  console.log(`Opaque-Box E2E Test Suite Runner (winter-smog-companion)

Usage:
  node "d:\\virtula war\\tests\\e2e-suite\\run-e2e.mjs" [options]

Options:
  --tier=1|2|3|4|all   Select tier to execute (default: all)
  --require-browser    Fail browser tests instead of skipping if Playwright/browser is unavailable
  --help, -h           Show this usage help and exit 0

Environment Variables:
  E2E_BASE_URL         Target server URL (fallback: BASE_URL, default: http://localhost:3000)
  BASE_URL             Alternate server URL env var
  E2E_AUTO_START=1     Auto-start 'npm start' in d:\\virtula war if server is unreachable,
                       snapshot/restore data/store.json, and kill server tree on exit
  E2E_REQUIRE_BROWSER=1  Same as --require-browser (also honors REQUIRE_BROWSER=1)
  E2E_RUN_ID           Optional deterministic run identifier for mutating tests
  E2E_BROWSER_PATH     Optional explicit Chromium/Chrome/Edge executable path
`);
}

function parseArgs(argv) {
  let tier = 'all';
  let requireBrowser = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--require-browser') {
      requireBrowser = true;
    } else if (arg.startsWith('--tier=')) {
      tier = arg.slice('--tier='.length).trim().toLowerCase();
    } else if (arg === '--tier' && i + 1 < argv.length) {
      tier = argv[++i].trim().toLowerCase();
    } else {
      throw new Error(`Unknown CLI argument: ${arg}. Pass --help for usage.`);
    }
  }

  if (!['1', '2', '3', '4', 'all'].includes(tier)) {
    throw new Error(`Invalid --tier value '${tier}'. Expected 1, 2, 3, 4, or all.`);
  }

  return { tier, requireBrowser, help };
}

function resolveFiles(tier) {
  if (tier === 'all') {
    return [TIER_FILES[1], TIER_FILES[2], TIER_FILES[3], TIER_FILES[4]];
  }
  return [TIER_FILES[Number(tier)]];
}

function runNodeTests(files, childEnv) {
  return new Promise((resolve, reject) => {
    const args = ['--test', '--test-reporter=spec', ...files];
    const child = spawn(process.execPath, args, {
      cwd: __dirname,
      env: childEnv,
      stdio: 'inherit',
    });

    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) {
        resolve(1);
      } else {
        resolve(code ?? 1);
      }
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    process.exitCode = 0;
    return;
  }

  const baseUrl = getBaseUrl();
  const runId = getRunId();
  const requireBrowser =
    opts.requireBrowser ||
    process.env.E2E_REQUIRE_BROWSER === '1' ||
    process.env.REQUIRE_BROWSER === '1';

  const files = resolveFiles(opts.tier);
  console.log(`[e2e-suite] tier=${opts.tier} baseUrl=${baseUrl} runId=${runId} requireBrowser=${requireBrowser}`);

  const serverHandle = await ensureServerReady({ baseUrl });
  const handleSignal = async () => {
    await serverHandle.cleanup();
    process.exit(130);
  };
  process.once('SIGINT', handleSignal);
  process.once('SIGTERM', handleSignal);

  try {
    const childEnv = {
      ...process.env,
      E2E_BASE_URL: baseUrl,
      BASE_URL: baseUrl,
      E2E_RUN_ID: runId,
      ...(requireBrowser ? { E2E_REQUIRE_BROWSER: '1', REQUIRE_BROWSER: '1' } : {}),
    };

    const exitCode = await runNodeTests(files, childEnv);
    process.exitCode = exitCode;
  } finally {
    process.removeListener('SIGINT', handleSignal);
    process.removeListener('SIGTERM', handleSignal);
    await serverHandle.cleanup();
  }
}

main().catch((err) => {
  console.error(`[e2e-suite] Error: ${err?.message || err}`);
  process.exitCode = 1;
});
