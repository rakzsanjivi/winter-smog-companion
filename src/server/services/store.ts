import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  SEEDED_COMMUNITY_HUBS,
  computeCommunityImpact,
} from '../../shared/communityEngine.js';
import { CommunityHubSchema, SavedPlanSchema } from '../../shared/schemas.js';
import type {
  CommunityHub,
  CommunityHubInput,
  SavedPlan,
  SavedPlanInput,
} from '../../shared/types.js';

interface StorePayload {
  version: 1;
  hubs: CommunityHub[];
  plans: SavedPlan[];
}

export interface Store {
  readonly storePath: string;
  listHubs(): Promise<CommunityHub[]>;
  createHub(input: CommunityHubInput): Promise<CommunityHub>;
  createPlan(
    input: SavedPlanInput,
    summarySnapshot?: SavedPlan['summarySnapshot'],
  ): Promise<SavedPlan>;
  getPlanById(id: string): Promise<SavedPlan | undefined>;
}

const SummarySnapshotSchema = z.object({
  inhaledPm25BaselineUgDay: z.number().finite().min(0),
  inhaledPm25AfterUgDay: z.number().finite().min(0),
  inhaledReductionPct: z.number().finite().min(0).max(100),
  avoidedPm25GramsDay: z.number().finite().min(0),
  avoidedCo2eKgDay: z.number().finite().min(0),
});

const PersistedPlanRecordSchema = SavedPlanSchema.extend({
  summarySnapshot: SummarySnapshotSchema.optional(),
});

const StoreFileSchema = z.object({
  version: z.literal(1),
  hubs: z.array(CommunityHubSchema),
  plans: z.array(PersistedPlanRecordSchema),
});

const storeLocks = new Map<string, Promise<void>>();
const WINDOWS_RETRY_DELAYS_MS = [15, 30, 60, 100, 150, 220] as const;

function normalizeLockKey(storePath: string): string {
  const resolved = path.resolve(storePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isTransientWindowsFsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
}

function isEnoentError(err: unknown): boolean {
  return Boolean(
    err && typeof err === 'object' && (err as { code?: unknown }).code === 'ENOENT',
  );
}

async function withStoreLock<T>(
  storePath: string,
  task: () => Promise<T>,
): Promise<T> {
  const key = normalizeLockKey(storePath);
  const previous = storeLocks.get(key) ?? Promise.resolve();

  let releaseCurrent!: () => void;
  const currentDone = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });

  const tail = previous.then(() => currentDone);
  storeLocks.set(key, tail);

  await previous;
  try {
    return await task();
  } finally {
    releaseCurrent();
    if (storeLocks.get(key) === tail) {
      storeLocks.delete(key);
    }
  }
}

async function readFileWithRetry(filePath: string): Promise<string> {
  let attempt = 0;
  while (true) {
    try {
      return await fs.promises.readFile(filePath, 'utf8');
    } catch (err) {
      if (
        isTransientWindowsFsError(err) &&
        attempt < WINDOWS_RETRY_DELAYS_MS.length
      ) {
        await sleep(WINDOWS_RETRY_DELAYS_MS[attempt]);
        attempt++;
        continue;
      }
      throw err;
    }
  }
}

async function writeAtomicJson(
  filePath: string,
  payload: StorePayload,
): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.promises.mkdir(dir, { recursive: true });

  const tmpPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const serialized = JSON.stringify(payload, null, 2);

  let handle: fs.promises.FileHandle | undefined;
  let renamed = false;

  try {
    handle = await fs.promises.open(tmpPath, 'w');
    await handle.writeFile(serialized, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;

    let attempt = 0;
    while (true) {
      try {
        await fs.promises.rename(tmpPath, filePath);
        renamed = true;
        break;
      } catch (err) {
        if (
          isTransientWindowsFsError(err) &&
          attempt < WINDOWS_RETRY_DELAYS_MS.length
        ) {
          await sleep(WINDOWS_RETRY_DELAYS_MS[attempt]);
          attempt++;
          continue;
        }
        throw err;
      }
    }
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
    }
    if (!renamed) {
      await fs.promises.unlink(tmpPath).catch(() => {});
    }
  }
}

function cloneSeededHubs(): CommunityHub[] {
  return SEEDED_COMMUNITY_HUBS.map((hub) => ({
    ...hub,
    focusTags: [...hub.focusTags],
    selectedPlaybookIds: [...hub.selectedPlaybookIds],
    location: { ...hub.location },
  }));
}

function enrichHub(hub: CommunityHub): CommunityHub {
  return {
    ...hub,
    impactSummary: computeCommunityImpact(
      hub.location,
      hub.householdsParticipating,
      hub.selectedPlaybookIds,
    ),
  };
}

async function readOrSeedStoreUnlocked(storePath: string): Promise<StorePayload> {
  try {
    const raw = await readFileWithRetry(storePath);
    const parsedJson: unknown = JSON.parse(raw);
    const validated = StoreFileSchema.safeParse(parsedJson);
    if (validated.success) {
      return {
        version: 1,
        hubs: validated.data.hubs,
        plans: validated.data.plans,
      };
    }
    throw new Error('Store file failed schema validation');
  } catch (err) {
    if (isEnoentError(err)) {
      const seeded: StorePayload = {
        version: 1,
        hubs: cloneSeededHubs(),
        plans: [],
      };
      await writeAtomicJson(storePath, seeded);
      return seeded;
    }
    throw err;
  }
}

export function createStore(storePath: string): Store {
  const resolvedPath = path.resolve(storePath);

  return {
    storePath: resolvedPath,

    async listHubs(): Promise<CommunityHub[]> {
      return withStoreLock(resolvedPath, async () => {
        const data = await readOrSeedStoreUnlocked(resolvedPath);
        return data.hubs.map(enrichHub);
      });
    },

    async createHub(input: CommunityHubInput): Promise<CommunityHub> {
      return withStoreLock(resolvedPath, async () => {
        const data = await readOrSeedStoreUnlocked(resolvedPath);
        const newHub: CommunityHub = {
          ...input,
          id: `hub-${crypto.randomUUID().slice(0, 8)}`,
          createdAt: new Date().toISOString(),
        };
        const updated: StorePayload = {
          version: 1,
          hubs: [...data.hubs, newHub],
          plans: data.plans,
        };
        await writeAtomicJson(resolvedPath, updated);
        return enrichHub(newHub);
      });
    },

    async createPlan(
      input: SavedPlanInput,
      summarySnapshot?: SavedPlan['summarySnapshot'],
    ): Promise<SavedPlan> {
      return withStoreLock(resolvedPath, async () => {
        const data = await readOrSeedStoreUnlocked(resolvedPath);
        const id = `plan-${crypto.randomUUID().slice(0, 10)}`;
        const newPlan: SavedPlan = {
          ...input,
          id,
          createdAt: new Date().toISOString(),
          sharePath: `/plan/${id}`,
          ...(summarySnapshot ? { summarySnapshot } : {}),
        };
        const updated: StorePayload = {
          version: 1,
          hubs: data.hubs,
          plans: [...data.plans, newPlan],
        };
        await writeAtomicJson(resolvedPath, updated);
        return newPlan;
      });
    },

    async getPlanById(id: string): Promise<SavedPlan | undefined> {
      return withStoreLock(resolvedPath, async () => {
        const data = await readOrSeedStoreUnlocked(resolvedPath);
        return data.plans.find((plan) => plan.id === id);
      });
    },
  };
}
