import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  getPlaybookById,
  getPlaybooksForLocation,
} from '../shared/communityEngine.js';
import { evaluateGuidance } from '../shared/exposureEngine.js';
import {
  AssistantRequestSchema,
  CommunityHubInputSchema,
  GuidanceRequestSchema,
  SavedPlanInputSchema,
  formatZodFieldErrors,
} from '../shared/schemas.js';
import type { SavedPlan } from '../shared/types.js';
import { AqiLookupQuerySchema, lookupCityAqi } from './services/aqiLookup.js';
import {
  generateAssistantReplyWithOptionalLlm,
  synthesizeGuidanceWithOptionalLlm,
} from './services/guidanceEngine.js';
import { createStore } from './services/store.js';

export interface CreateAppOptions {
  storePath?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  llmTimeoutMs?: number;
  aqiTimeoutMs?: number;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = express();
  const env = options.env ?? process.env;
  const defaultStorePath = env.VERCEL
    ? path.join('/tmp', 'winter-smog-store.json')
    : path.resolve(process.cwd(), 'data/store.json');
  const resolvedStorePath =
    options.storePath ?? env.STORE_PATH ?? defaultStorePath;
  const store = createStore(resolvedStorePath);

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'winter-smog-companion' });
  });

  app.post('/api/guidance', async (req, res) => {
    const parsed = GuidanceRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json(formatZodFieldErrors(parsed.error));
      return;
    }

    const guidance = await synthesizeGuidanceWithOptionalLlm(parsed.data, {
      env,
      fetchFn: options.fetchFn,
      timeoutMs: options.llmTimeoutMs,
    });
    res.json(guidance);
  });

  app.post('/api/assistant', async (req, res) => {
    const parsed = AssistantRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json(formatZodFieldErrors(parsed.error));
      return;
    }

    const reply = await generateAssistantReplyWithOptionalLlm(parsed.data, {
      env,
      fetchFn: options.fetchFn,
      timeoutMs: options.llmTimeoutMs,
    });
    res.json(reply);
  });

  app.get('/api/aqi/lookup', async (req, res) => {
    const parsed = AqiLookupQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json(formatZodFieldErrors(parsed.error));
      return;
    }

    const result = await lookupCityAqi(
      parsed.data.city,
      parsed.data.lat,
      parsed.data.lon,
      {
        fetchFn: options.fetchFn,
        timeoutMs: options.aqiTimeoutMs,
      },
    );
    res.json(result);
  });

  app.get('/api/community/hubs', async (_req, res) => {
    const hubs = await store.listHubs();
    res.json({ hubs });
  });

  app.post('/api/community/hubs', async (req, res) => {
    const parsed = CommunityHubInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json(formatZodFieldErrors(parsed.error));
      return;
    }

    const validPlaybookIds = parsed.data.selectedPlaybookIds.filter((id) =>
      Boolean(getPlaybookById(id)),
    );
    const hubInput =
      validPlaybookIds.length > 0
        ? { ...parsed.data, selectedPlaybookIds: validPlaybookIds }
        : {
            ...parsed.data,
            selectedPlaybookIds: getPlaybooksForLocation(parsed.data.location)
              .slice(0, 2)
              .map((pb) => pb.id),
          };
    const hub = await store.createHub(hubInput);
    res.status(201).json({ hub });
  });

  app.post('/api/plans', async (req, res) => {
    const parsed = SavedPlanInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json(formatZodFieldErrors(parsed.error));
      return;
    }

    const evaluated = evaluateGuidance(
      parsed.data.location,
      parsed.data.household,
      parsed.data.selectedActionIds,
    );
    const summarySnapshot: NonNullable<SavedPlan['summarySnapshot']> = {
      inhaledPm25BaselineUgDay: evaluated.baseline.inhaledPm25UgDay,
      inhaledPm25AfterUgDay: evaluated.afterSelection.inhaledPm25UgDay,
      inhaledReductionPct: evaluated.afterSelection.inhaledReductionPct,
      avoidedPm25GramsDay: evaluated.afterSelection.avoidedPm25GramsDay,
      avoidedCo2eKgDay: evaluated.afterSelection.avoidedCo2eKgDay,
    };

    const plan = await store.createPlan(parsed.data, summarySnapshot);
    res.status(201).json({
      id: plan.id,
      sharePath: plan.sharePath ?? `/plan/${plan.id}`,
      plan,
    });
  });

  app.get('/api/plans/:id', async (req, res) => {
    const rawId = req.params.id;
    const planId = typeof rawId === 'string' ? rawId.trim() : '';
    if (!planId || planId.length > 80) {
      res.status(404).json({ error: 'Plan not found' });
      return;
    }

    const plan = await store.getPlanById(planId);
    if (!plan) {
      res.status(404).json({ error: 'Plan not found' });
      return;
    }

    res.json({ plan });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  const relClientDir = path.resolve(import.meta.dirname, '../client');
  const cwdClientDir = path.resolve(process.cwd(), 'dist/client');
  const clientDir = fs.existsSync(path.join(relClientDir, 'index.html'))
    ? relClientDir
    : cwdClientDir;

  if (fs.existsSync(path.join(clientDir, 'index.html'))) {
    app.use(express.static(clientDir));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      return;
    }

    const maybeHttpErr = err as { status?: number; type?: string };
    if (err instanceof URIError) {
      res.status(400).json({ error: 'Malformed request URL' });
      return;
    }

    if (
      err instanceof SyntaxError &&
      (maybeHttpErr.status === 400 || maybeHttpErr.type === 'entity.parse.failed')
    ) {
      res.status(400).json({ error: 'Invalid JSON request body' });
      return;
    }

    if (maybeHttpErr?.status === 413 || maybeHttpErr?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload too large' });
      return;
    }

    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

function isMainEntry(): boolean {
  if (!process.argv[1]) return false;
  try {
    const argPath = fs.realpathSync.native(path.resolve(process.argv[1]));
    const selfPath = fs.realpathSync.native(fileURLToPath(import.meta.url));
    return process.platform === 'win32'
      ? argPath.toLowerCase() === selfPath.toLowerCase()
      : argPath === selfPath;
  } catch {
    return false;
  }
}

if (isMainEntry()) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  app.listen(port, () => {
    console.log(`winter-smog-companion listening on http://localhost:${port}`);
  });
}
