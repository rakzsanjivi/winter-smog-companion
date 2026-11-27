import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { getBaseUrl } from './httpClient.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const STORE_PATH = path.join(REPO_ROOT, 'data', 'store.json');

/**
 * Checks GET /api/health -> 200 { ok: true }.
 */
export async function isServerHealthy(baseUrl = getBaseUrl()) {
  const url = `${baseUrl.replace(/\/+$/, '')}/api/health`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(2000),
    });
    if (res.status !== 200) return false;
    const data = await res.json();
    return Boolean(data && data.ok === true);
  } catch {
    return false;
  }
}

function killProcessTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        // Process already exited
      }
    }
  }
}

function snapshotStore() {
  try {
    if (fs.existsSync(STORE_PATH)) {
      return { existed: true, content: fs.readFileSync(STORE_PATH) };
    }
  } catch {
    // Ignore read error during snapshot
  }
  return { existed: false, content: null };
}

function restoreStore(snapshot) {
  if (!snapshot) return;
  try {
    if (snapshot.existed && snapshot.content !== null) {
      fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
      fs.writeFileSync(STORE_PATH, snapshot.content);
    } else if (!snapshot.existed && fs.existsSync(STORE_PATH)) {
      fs.rmSync(STORE_PATH, { force: true });
    }
  } catch {
    // Best-effort restore
  }
}

/**
 * Ensures the target server is reachable.
 * - When E2E_AUTO_START !== '1': polls up to 3s and throws a clear instructional error if unreachable.
 * - When E2E_AUTO_START === '1' and unreachable: snapshots data/store.json, spawns `npm start`
 *   in d:\virtula war with PORT extracted from baseUrl, polls up to 30s, and returns async cleanup().
 */
export async function ensureServerReady(options = {}) {
  const baseUrl = (options.baseUrl || getBaseUrl()).replace(/\/+$/, '');
  const autoStart = options.autoStart ?? process.env.E2E_AUTO_START === '1';

  if (!autoStart) {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      if (await isServerHealthy(baseUrl)) {
        return { baseUrl, autoStarted: false, cleanup: async () => {} };
      }
      await delay(300);
    }
    throw new Error(
      `Target server at ${baseUrl} is unreachable (GET /api/health did not return 200 { ok: true }).\n` +
        `Start the local server in "${REPO_ROOT}" (e.g. "npm run build && npm start") or re-run with E2E_AUTO_START=1.`,
    );
  }

  if (await isServerHealthy(baseUrl)) {
    return { baseUrl, autoStarted: false, cleanup: async () => {} };
  }

  const parsedUrl = new URL(baseUrl);
  const port = parsedUrl.port || (parsedUrl.protocol === 'https:' ? '443' : '80');
  const storeSnapshot = snapshotStore();

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const child = spawn(npmCmd, ['start'], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    shell: process.platform === 'win32',
    detached: process.platform !== 'win32',
  });

  const logs = [];
  const appendLog = (chunk) => {
    const text = chunk.toString('utf8');
    logs.push(text);
    if (logs.length > 40) logs.shift();
  };
  child.stdout?.on('data', appendLog);
  child.stderr?.on('data', appendLog);

  let exitedEarly = null;
  child.once('exit', (code, signal) => {
    exitedEarly = { code, signal };
  });

  const cleanup = async () => {
    killProcessTree(child.pid);
    await delay(200);
    restoreStore(storeSnapshot);
  };

  const deadline = Date.now() + 30000;
  try {
    while (Date.now() < deadline) {
      if (exitedEarly) {
        throw new Error(
          `Auto-started server exited prematurely (code=${exitedEarly.code}, signal=${exitedEarly.signal}).\n` +
            `Logs:\n${logs.join('')}`,
        );
      }
      if (await isServerHealthy(baseUrl)) {
        return { baseUrl, autoStarted: true, pid: child.pid, cleanup };
      }
      await delay(300);
    }
    throw new Error(
      `Timed out waiting 30s for auto-started server at ${baseUrl}/api/health.\nLogs:\n${logs.join('')}`,
    );
  } catch (err) {
    await cleanup();
    throw err;
  }
}
