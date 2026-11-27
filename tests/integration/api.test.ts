import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type CreateAppOptions } from '../../src/server/index.js';
import { aqiFromPm25 } from '../../src/shared/exposureEngine.js';
import {
  DEMO_PERSONAS,
  LOCATION_PRESETS,
  getLocationPresetById,
} from '../../src/shared/presets.js';
import { CommunityHubSchema } from '../../src/shared/schemas.js';
import type {
  AqiLookupResponse,
  AssistantResponse,
  CommunityHub,
  GuidanceResponse,
  SavedPlan,
} from '../../src/shared/types.js';

interface TestServerContext {
  baseUrl: string;
  tmpDir: string;
  storePath: string;
  close: () => Promise<void>;
}

const activeServers: TestServerContext[] = [];

async function startTestServer(
  extraOptions: Omit<CreateAppOptions, 'storePath'> & { storePath?: string } = {},
): Promise<TestServerContext> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wsc-api-test-'));
  const storePath = extraOptions.storePath ?? path.join(tmpDir, 'store.json');
  const app = createApp({
    ...extraOptions,
    storePath,
    env: extraOptions.env ?? {},
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const ctx: TestServerContext = {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    tmpDir,
    storePath,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
  activeServers.push(ctx);
  return ctx;
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const ctx = activeServers.pop()!;
    await ctx.close();
  }
});

describe('Suite 1: Health, API 404 JSON & Malformed JSON Error Middleware', () => {
  it('serves /api/health, returns JSON 404 for unknown /api/* routes, and returns 400 JSON without stack trace on malformed JSON', async () => {
    const { baseUrl } = await startTestServer();

    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({
      ok: true,
      service: 'winter-smog-companion',
    });

    for (const method of ['GET', 'POST'] as const) {
      const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist`, {
        method,
      });
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.headers.get('content-type')).toContain(
        'application/json',
      );
      const body = (await notFoundRes.json()) as { error: string };
      expect(typeof body.error).toBe('string');
      expect(body.error.length).toBeGreaterThan(0);
    }

    const badJsonRes = await fetch(`${baseUrl}/api/guidance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-valid-json',
    });
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.headers.get('content-type')).toContain(
      'application/json',
    );
    const badText = await badJsonRes.text();
    const badBody = JSON.parse(badText) as { error: string };
    expect(badBody.error).toBeTruthy();
    expect(badText).not.toContain('SyntaxError');
    expect(badText).not.toContain('node_modules');

    const badUriRes = await fetch(`${baseUrl}/api/plans/%E0%A4%A`);
    expect(badUriRes.status).toBe(400);
    expect(badUriRes.headers.get('content-type')).toContain(
      'application/json',
    );
    const badUriText = await badUriRes.text();
    expect(JSON.parse(badUriText)).toEqual({ error: 'Malformed request URL' });
    expect(badUriText).not.toContain('URIError');
  });
});

describe('Suite 2: POST /api/guidance', () => {
  it('returns 200 GuidanceResponse with 3 categories, supports custom location without id, and diverges across presets', async () => {
    const { baseUrl } = await startTestServer();
    const delhi = getLocationPresetById('delhi-ncr')!;
    const london = getLocationPresetById('london')!;
    const persona = DEMO_PERSONAS[0].profile;

    const delhiRes = await fetch(`${baseUrl}/api/guidance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ location: delhi, household: persona }),
    });
    expect(delhiRes.status).toBe(200);
    const delhiJson = (await delhiRes.json()) as GuidanceResponse;
    expect(delhiJson.selectedActionIds).toHaveLength(3);
    expect(delhiJson.hourlyCurve).toHaveLength(24);
    expect(delhiJson.providerMeta.engine).toBe('local-reasoning');

    const categories = new Set(delhiJson.recommendations.map((r) => r.category));
    expect(categories.size).toBe(3);

    const { id: _omittedId, ...londonWithoutId } = london;
    const customEmptyRes = await fetch(`${baseUrl}/api/guidance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        location: londonWithoutId,
        household: persona,
        selectedActionIds: [],
      }),
    });
    expect(customEmptyRes.status).toBe(200);
    const londonJson = (await customEmptyRes.json()) as GuidanceResponse;
    expect(londonJson.afterSelection.inhaledReductionPct).toBe(0);
    expect(londonJson.situationBrief.headline).not.toBe(
      delhiJson.situationBrief.headline,
    );
    expect(londonJson.baseline.inhaledPm25UgDay).toBeLessThan(
      delhiJson.baseline.inhaledPm25UgDay,
    );
  });

  it('returns 400 with fieldErrors on invalid location/household inputs including empty id string', async () => {
    const { baseUrl } = await startTestServer();
    const res = await fetch(`${baseUrl}/api/guidance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        location: {
          ...LOCATION_PRESETS[0],
          id: '',
          city: '   ',
          pm25: -10,
        },
        household: {
          ...DEMO_PERSONAS[0].profile,
          householdSize: 2.5,
          commuteMode: 'jetpack',
        },
      }),
    });

    expect(res.status).toBe(400);
    const errBody = (await res.json()) as {
      error: string;
      fieldErrors?: Record<string, string>;
    };
    expect(errBody.fieldErrors?.['location.id']).toBeTruthy();
    expect(errBody.fieldErrors?.['location.city']).toBeTruthy();
    expect(errBody.fieldErrors?.['location.pm25']).toBeTruthy();
    expect(errBody.fieldErrors?.['household.householdSize']).toBeTruthy();
    expect(errBody.fieldErrors?.['household.commuteMode']).toBeTruthy();
  });
});

describe('Suite 3: POST /api/assistant', () => {
  it('returns grounded answer and followUpSuggestions on valid request, and 400 on blank question', async () => {
    const { baseUrl } = await startTestServer();
    const res = await fetch(`${baseUrl}/api/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'When is it safest for my child to walk outside today?',
        location: LOCATION_PRESETS[0],
        household: DEMO_PERSONAS[0].profile,
        activeActionIds: ['shift-errands-to-mixing-window'],
        history: [{ role: 'user', content: 'Help with morning routine.' }],
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as AssistantResponse;
    expect(body.answer).toContain('Delhi NCR');
    expect(body.followUpSuggestions.length).toBeGreaterThanOrEqual(2);
    expect(body.providerMeta.engine).toBe('local-reasoning');

    const badRes = await fetch(`${baseUrl}/api/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: '   ',
        location: LOCATION_PRESETS[0],
        household: DEMO_PERSONAS[0].profile,
        activeActionIds: [],
      }),
    });
    expect(badRes.status).toBe(400);
    const badBody = (await badRes.json()) as {
      fieldErrors?: Record<string, string>;
    };
    expect(badBody.fieldErrors?.question).toBeTruthy();
  });
});

describe('Suite 4: GET /api/aqi/lookup', () => {
  it('returns 200 preset-fallback deterministically when external fetch fails or times out', async () => {
    const offlineFetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const { baseUrl } = await startTestServer({
      fetchFn: offlineFetch as unknown as typeof fetch,
    });

    const delhiRes = await fetch(`${baseUrl}/api/aqi/lookup?city=Delhi%20NCR`);
    expect(delhiRes.status).toBe(200);
    const delhiBody = (await delhiRes.json()) as AqiLookupResponse;
    expect(delhiBody.source).toBe('preset-fallback');
    expect(delhiBody.aqi).toBe(aqiFromPm25(delhiBody.pm25));

    const custom1 = (await (
      await fetch(`${baseUrl}/api/aqi/lookup?city=Reykjavik`)
    ).json()) as AqiLookupResponse;
    const custom2 = (await (
      await fetch(`${baseUrl}/api/aqi/lookup?city=Reykjavik`)
    ).json()) as AqiLookupResponse;
    expect(custom1.source).toBe('preset-fallback');
    expect(custom1.pm25).toBe(custom2.pm25);
    expect(custom1.aqi).toBe(aqiFromPm25(custom1.pm25));

    const emptyCoordRes = await fetch(
      `${baseUrl}/api/aqi/lookup?city=Delhi&lat=&lon=`,
    );
    expect(emptyCoordRes.status).toBe(200);
    const emptyCoordBody = (await emptyCoordRes.json()) as AqiLookupResponse;
    expect(emptyCoordBody.city).toBe('Delhi NCR');

    const shortCityRes = await fetch(`${baseUrl}/api/aqi/lookup?city=la`);
    expect(shortCityRes.status).toBe(200);
    const shortCityBody = (await shortCityRes.json()) as AqiLookupResponse;
    expect(shortCityBody.city).toBe('la');
    expect(shortCityBody.city).not.toBe('Salt Lake City');

    const badCoordRes = await fetch(
      `${baseUrl}/api/aqi/lookup?city=Delhi&lat=abc`,
    );
    expect(badCoordRes.status).toBe(400);
    const badCoordBody = (await badCoordRes.json()) as {
      error: string;
      fieldErrors?: Record<string, string>;
    };
    expect(badCoordBody.error).toBeTruthy();
    expect(badCoordBody.fieldErrors?.lat).toBeTruthy();
  });

  it('returns 200 live observation when Open-Meteo endpoints succeed and 400 when city is blank', async () => {
    const liveFetch = async (url: string | URL) => {
      const s = String(url);
      if (s.includes('geocoding-api.open-meteo.com')) {
        return new Response(
          JSON.stringify({
            results: [
              { name: 'Salt Lake City', latitude: 40.76, longitude: -111.89 },
            ],
          }),
          { status: 200 },
        );
      }
      if (s.includes('air-quality-api.open-meteo.com')) {
        return new Response(
          JSON.stringify({ current: { pm2_5: 44.2, us_aqi: null } }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          current: { temperature_2m: -2.5, relative_humidity_2m: 71 },
        }),
        { status: 200 },
      );
    };

    const { baseUrl } = await startTestServer({
      fetchFn: liveFetch as unknown as typeof fetch,
    });

    const liveRes = await fetch(
      `${baseUrl}/api/aqi/lookup?city=Salt%20Lake%20City`,
    );
    expect(liveRes.status).toBe(200);
    const liveBody = (await liveRes.json()) as AqiLookupResponse;
    expect(liveBody.source).toBe('live');
    expect(liveBody.pm25).toBe(44.2);
    expect(liveBody.aqi).toBe(aqiFromPm25(44.2));
    expect(liveBody.tempC).toBe(-2.5);
    expect(liveBody.humidityPct).toBe(71);

    const badRes = await fetch(`${baseUrl}/api/aqi/lookup?city=%20%20`);
    expect(badRes.status).toBe(400);
    const badBody = (await badRes.json()) as {
      fieldErrors?: Record<string, string>;
    };
    expect(badBody.fieldErrors?.city).toBeTruthy();
  });
});

describe('Suite 5: GET & POST /api/community/hubs', () => {
  it('seeds 4 valid hubs, persists created hubs across restarts, and rejects invalid inputs', async () => {
    const { baseUrl, storePath } = await startTestServer();

    const listRes = await fetch(`${baseUrl}/api/community/hubs`);
    expect(listRes.status).toBe(200);
    const { hubs: initialHubs } = (await listRes.json()) as {
      hubs: CommunityHub[];
    };
    expect(initialHubs).toHaveLength(4);
    for (const hub of initialHubs) {
      expect(CommunityHubSchema.safeParse(hub).success).toBe(true);
      expect(hub.impactSummary?.dailyPm25AvoidedGrams).toBeGreaterThan(0);
    }

    const createRes = await fetch(`${baseUrl}/api/community/hubs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Rohini Sector 13 Clean Block',
        city: 'Delhi NCR',
        neighborhood: 'Rohini Sector 13',
        householdsParticipating: 75,
        focusTags: ['zero-burning', 'school-corridor'],
        location: LOCATION_PRESETS[0],
        selectedPlaybookIds: [
          'zero-leaf-waste-burn-watch',
          'school-gate-no-idling',
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const { hub: createdHub } = (await createRes.json()) as {
      hub: CommunityHub;
    };
    expect(createdHub.id).toBeTruthy();
    expect(createdHub.impactSummary?.householdsParticipating).toBe(75);

    // Verify persistence via a fresh createApp pointing at the exact same storePath
    const secondServer = await startTestServer({ storePath });
    const afterListRes = await fetch(
      `${secondServer.baseUrl}/api/community/hubs`,
    );
    const { hubs: persistedHubs } = (await afterListRes.json()) as {
      hubs: CommunityHub[];
    };
    expect(persistedHubs).toHaveLength(5);
    expect(persistedHubs.some((h) => h.id === createdHub.id)).toBe(true);

    const badCreate = await fetch(`${baseUrl}/api/community/hubs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '',
        city: 'Delhi NCR',
        neighborhood: 'Rohini',
        householdsParticipating: 0,
        focusTags: [],
        location: LOCATION_PRESETS[0],
        selectedPlaybookIds: [],
      }),
    });
    expect(badCreate.status).toBe(400);
  });
});

describe('Suite 6: POST /api/plans & GET /api/plans/:id', () => {
  it('saves a plan preserving selectedActionIds and summarySnapshot, retrieves it, and handles 404/400', async () => {
    const { baseUrl, storePath } = await startTestServer();
    const chosenActions = [
      'shift-errands-to-mixing-window',
      'inversion-window-seal-and-purge',
    ];

    const createRes = await fetch(`${baseUrl}/api/plans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Delhi Family Winter Plan',
        location: LOCATION_PRESETS[0],
        household: DEMO_PERSONAS[0].profile,
        selectedActionIds: chosenActions,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      sharePath: string;
      plan: SavedPlan;
    };
    expect(created.sharePath).toBe(`/plan/${created.id}`);
    expect(created.plan.selectedActionIds).toEqual(chosenActions);
    expect(created.plan.summarySnapshot?.inhaledReductionPct).toBeGreaterThan(
      0,
    );

    const secondServer = await startTestServer({ storePath });
    const getRes = await fetch(
      `${secondServer.baseUrl}/api/plans/${created.id}`,
    );
    expect(getRes.status).toBe(200);
    const { plan: fetchedPlan } = (await getRes.json()) as { plan: SavedPlan };
    expect(fetchedPlan.id).toBe(created.id);
    expect(fetchedPlan.title).toBe('Delhi Family Winter Plan');
    expect(fetchedPlan.selectedActionIds).toEqual(chosenActions);
    expect(fetchedPlan.summarySnapshot).toEqual(created.plan.summarySnapshot);

    const missingRes = await fetch(`${baseUrl}/api/plans/nonexistent-plan-404`);
    expect(missingRes.status).toBe(404);
    expect(await missingRes.json()).toEqual({ error: 'Plan not found' });

    const invalidPlanRes = await fetch(`${baseUrl}/api/plans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '   ',
        location: LOCATION_PRESETS[0],
        household: DEMO_PERSONAS[0].profile,
        selectedActionIds: [],
        hubId: '',
      }),
    });
    expect(invalidPlanRes.status).toBe(400);
    const invalidJson = (await invalidPlanRes.json()) as {
      fieldErrors?: Record<string, string>;
    };
    expect(invalidJson.fieldErrors?.title).toBeTruthy();
    expect(invalidJson.fieldErrors?.hubId).toBeTruthy();
  });
});

describe('Suite 7: Concurrent Persistence Writes & Atomic Store Hygiene', () => {
  it('handles 12 concurrent POST /api/plans and 6 concurrent POST /api/community/hubs with zero lost writes or leftover .tmp files', async () => {
    const { baseUrl, tmpDir, storePath } = await startTestServer();

    const planRequests = Array.from({ length: 12 }, (_, idx) =>
      fetch(`${baseUrl}/api/plans`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `Concurrent Plan ${idx}`,
          location: LOCATION_PRESETS[idx % LOCATION_PRESETS.length],
          household: DEMO_PERSONAS[idx % DEMO_PERSONAS.length].profile,
          selectedActionIds: ['shift-errands-to-mixing-window'],
        }),
      }),
    );

    const hubRequests = Array.from({ length: 6 }, (_, idx) =>
      fetch(`${baseUrl}/api/community/hubs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `Concurrent Hub ${idx}`,
          city: LOCATION_PRESETS[idx % LOCATION_PRESETS.length].city,
          neighborhood: `Sector ${idx + 1}`,
          householdsParticipating: 20 + idx * 5,
          focusTags: ['clean-air-room'],
          location: LOCATION_PRESETS[idx % LOCATION_PRESETS.length],
          selectedPlaybookIds: ['diy-corsi-rosenthal-workshop'],
        }),
      }),
    );

    const responses = await Promise.all([...planRequests, ...hubRequests]);
    for (const res of responses) {
      expect(res.status).toBe(201);
    }

    const planPayloads = await Promise.all(
      responses.slice(0, 12).map((r) => r.json() as Promise<{ id: string }>),
    );
    const planIds = new Set(planPayloads.map((p) => p.id));
    expect(planIds.size).toBe(12);

    const hubsRes = await fetch(`${baseUrl}/api/community/hubs`);
    const { hubs } = (await hubsRes.json()) as { hubs: CommunityHub[] };
    expect(hubs).toHaveLength(10);

    for (const id of planIds) {
      const getPlanRes = await fetch(`${baseUrl}/api/plans/${id}`);
      expect(getPlanRes.status).toBe(200);
    }

    const parsedDisk = JSON.parse(fs.readFileSync(storePath, 'utf8')) as {
      hubs: unknown[];
      plans: unknown[];
    };
    expect(parsedDisk.hubs).toHaveLength(10);
    expect(parsedDisk.plans).toHaveLength(12);

    const tmpFiles = fs
      .readdirSync(tmpDir)
      .filter((name) => name.endsWith('.tmp'));
    expect(tmpFiles).toEqual([]);
  }, 15000);
});
