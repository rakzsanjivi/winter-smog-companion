import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/client/App.js';
import { ErrorBoundary } from '../../src/client/components/ErrorBoundary.js';
import { GuidanceProvider } from '../../src/client/context/GuidanceContext.js';
import { buildInversionChartGeometry } from '../../src/client/lib/chartGeometry.js';
import {
  ASSISTANT_STORAGE_KEY,
  INTAKE_STORAGE_KEY,
  clearPersistedAssistantHistory,
  loadPersistedAssistantHistory,
  loadPersistedIntakeState,
  savePersistedAssistantHistory,
  savePersistedIntakeState,
} from '../../src/client/lib/guidanceStorage.js';
import {
  applyLiveAqiToLocation,
  createDefaultLocation,
  getPm25Severity,
  sanitizeLocationForRequest,
  validateIntakeClient,
} from '../../src/client/lib/locationUtils.js';
import { detectUrlPlanSource } from '../../src/client/lib/planHydration.js';
import { encodePlanPayload } from '../../src/shared/communityEngine.js';
import { computeHourlyDispersionCurve } from '../../src/shared/exposureEngine.js';
import { DEMO_PERSONAS, LOCATION_PRESETS } from '../../src/shared/presets.js';
import { LocationContextSchema } from '../../src/shared/schemas.js';
import type { LocationContext } from '../../src/shared/types.js';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('locationUtils', () => {
  it('preserves preset id only when curated and unmodified, and omits id when edited', () => {
    const curated = createDefaultLocation();
    const preserved = sanitizeLocationForRequest(curated);
    expect(preserved.id).toBe('delhi-ncr');
    expect(LocationContextSchema.safeParse(preserved).success).toBe(true);

    const edited: LocationContext = { ...curated, pm25: 190 };
    const sanitizedEdited = sanitizeLocationForRequest(edited);
    expect('id' in sanitizedEdited).toBe(false);
    expect(LocationContextSchema.safeParse(sanitizedEdited).success).toBe(true);

    const emptyId: LocationContext = { ...curated, id: '', sourceProvenance: 'custom' };
    const sanitizedEmpty = sanitizeLocationForRequest(emptyId);
    expect('id' in sanitizedEmpty).toBe(false);
    expect(LocationContextSchema.safeParse(sanitizedEmpty).success).toBe(true);
  });

  it('applies live AQI response without stale id and preserves local pattern fields', () => {
    const prev = createDefaultLocation();
    const updated = applyLiveAqiToLocation(prev, {
      source: 'live',
      city: 'Lahore',
      pm25: 280,
      aqi: 330,
      tempC: 9,
      note: 'Open-Meteo live reading',
    });

    expect('id' in updated).toBe(false);
    expect(updated.city).toBe('Lahore');
    expect(updated.pm25).toBe(280);
    expect(updated.tempC).toBe(9);
    expect(updated.humidityPct).toBe(prev.humidityPct);
    expect(updated.dominantSource).toBe(prev.dominantSource);
    expect(updated.sourceProvenance).toBe('live');
    expect(LocationContextSchema.safeParse(updated).success).toBe(true);
  });

  it('validates intake fields using shared Zod schema and flags dot-path errors', () => {
    const validLoc = createDefaultLocation();
    const validHh = DEMO_PERSONAS[0].profile;
    expect(validateIntakeClient(validLoc, validHh)).toEqual({});

    const errors = validateIntakeClient(
      { ...validLoc, city: '   ', pm25: 2000 },
      { ...validHh, householdSize: 1.5, commuteKmOneWay: 500 },
    );

    expect(errors['location.city']).toBeDefined();
    expect(errors['location.pm25']).toBeDefined();
    expect(errors['household.householdSize']).toBeDefined();
    expect(errors['household.commuteKmOneWay']).toBeDefined();
  });

  it('classifies PM2.5 severity labels consistently', () => {
    expect(getPm25Severity(20)).toEqual({ label: 'Moderate', tone: 'clean' });
    expect(getPm25Severity(60)).toEqual({ label: 'High', tone: 'amber' });
    expect(getPm25Severity(150)).toEqual({ label: 'Severe', tone: 'severe' });
    expect(getPm25Severity(260)).toEqual({ label: 'Hazardous', tone: 'severe' });
  });
});

describe('guidanceStorage', () => {
  it('round-trips versioned intake state and handles corrupted or throwing storage safely', () => {
    const storage = createMemoryStorage();
    const loc = { ...createDefaultLocation(), pm25: 185, sourceProvenance: 'custom' as const };
    const hh = DEMO_PERSONAS[1].profile;

    savePersistedIntakeState(
      { location: loc, household: hh, selectedActionIds: ['act-1'], activePersonaId: null },
      storage,
    );

    const loaded = loadPersistedIntakeState(storage);
    expect(loaded.location.pm25).toBe(185);
    expect('id' in loaded.location).toBe(false);
    expect(loaded.household.sensitivity).toBe('cardiovascular_elderly');
    expect(loaded.selectedActionIds).toEqual(['act-1']);

    // Corrupt JSON
    storage.setItem(INTAKE_STORAGE_KEY, '{bad-json');
    expect(loadPersistedIntakeState(storage).location.city).toBe('Delhi NCR');

    // Wrong version & invalid bounds
    storage.setItem(
      INTAKE_STORAGE_KEY,
      JSON.stringify({ v: 99, location: { ...loc, pm25: 9999 }, household: hh }),
    );
    expect(loadPersistedIntakeState(storage).location.city).toBe('Delhi NCR');

    // Throwing storage (QuotaExceededError / SecurityError)
    const brokenStorage: Storage = {
      ...storage,
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    expect(() => savePersistedIntakeState({ location: loc, household: hh }, brokenStorage)).not.toThrow();
    expect(loadPersistedIntakeState(brokenStorage).location.city).toBe('Delhi NCR');
  });

  it('persists assistant history capped at 20 messages and clears cleanly', () => {
    const storage = createMemoryStorage();
    const many = Array.from({ length: 25 }, (_, i) => ({
      role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: `Message ${i}`,
    }));
    savePersistedAssistantHistory(many, storage);
    const loaded = loadPersistedAssistantHistory(storage);
    expect(loaded).toHaveLength(20);
    expect(loaded[0].content).toBe('Message 5');

    clearPersistedAssistantHistory(storage);
    expect(storage.getItem(ASSISTANT_STORAGE_KEY)).toBeNull();
    expect(loadPersistedAssistantHistory(storage)).toEqual([]);
  });
});

describe('planHydration', () => {
  it('decodes ?plan= payload and detects /plan/:id routes', () => {
    const encoded = encodePlanPayload({
      v: 1,
      title: 'Shared Salt Lake Plan',
      location: sanitizeLocationForRequest(LOCATION_PRESETS[1]),
      household: DEMO_PERSONAS[1].profile,
      selectedActionIds: ['routine-shift-commute'],
    });

    const qRes = detectUrlPlanSource(`?plan=${encoded}`, '/');
    expect(qRes.kind).toBe('query');
    if (qRes.kind === 'query') {
      expect(qRes.decoded.ok).toBe(true);
      if (qRes.decoded.ok) {
        expect(qRes.decoded.data.title).toBe('Shared Salt Lake Plan');
      }
    }

    const badRes = detectUrlPlanSource('?plan=not-valid-base64!!!', '/');
    expect(badRes.kind).toBe('query');
    if (badRes.kind === 'query') {
      expect(badRes.decoded.ok).toBe(false);
    }

    expect(detectUrlPlanSource('', '/plan/plan-abc-123')).toEqual({
      kind: 'server-id',
      id: 'plan-abc-123',
    });
    expect(detectUrlPlanSource('', '/plan/plan-4ab2a415-9/')).toEqual({
      kind: 'server-id',
      id: 'plan-4ab2a415-9',
    });
    expect(detectUrlPlanSource('', '/')).toEqual({ kind: 'none' });
  });
});

describe('ErrorBoundary', () => {
  it('renders children normally when no error is thrown', () => {
    const html = renderToStaticMarkup(
      createElement(ErrorBoundary, null, createElement('div', null, 'Safe child')),
    );
    expect(html).toContain('Safe child');
  });

  it('derives error state cleanly from thrown Error', () => {
    const derived = ErrorBoundary.getDerivedStateFromError(new Error('Boom'));
    expect(derived).toEqual({ hasError: true, errorMessage: 'Boom' });
  });
});

describe('chartGeometry', () => {
  it('builds 24 finite points rounded to <= 1 decimal place across all inversion patterns', () => {
    for (const preset of LOCATION_PRESETS) {
      const curve = computeHourlyDispersionCurve(preset);
      const geom = buildInversionChartGeometry(curve);
      expect(geom.points).toHaveLength(24);
      expect(geom.bestBands.length).toBeGreaterThanOrEqual(1);
      expect(geom.peakBands.length).toBeGreaterThanOrEqual(1);

      for (const pt of geom.points) {
        expect(Number.isFinite(pt.x)).toBe(true);
        expect(Number.isFinite(pt.y)).toBe(true);
        expect(Math.round(pt.x * 10) / 10).toBe(pt.x);
        expect(Math.round(pt.y * 10) / 10).toBe(pt.y);
      }
    }
  });

  it('keeps bestBands and peakBands strictly within [plotLeft, plotRight] when bestStartHour === 23 or peakStartHour === 23', () => {
    const makeCurve = (specialHours: number[], specialPm25: number, baselinePm25: number) =>
      Array.from({ length: 24 }, (_, hour) => ({
        hour,
        label: `${String(hour).padStart(2, '0')}:00`,
        outdoorPm25: specialHours.includes(hour) ? specialPm25 : baselinePm25,
        riskLevel: (specialHours.includes(hour) ? specialPm25 : baselinePm25) >= 200 ? ('hazardous' as const) : ('moderate' as const),
      }));

    // Hours 23, 0, 1 lowest -> bestStartHour === 23
    const bestAt23 = buildInversionChartGeometry(makeCurve([23, 0, 1], 12, 180));
    expect(bestAt23.bestBands.length).toBeGreaterThanOrEqual(1);
    for (const band of [...bestAt23.bestBands, ...bestAt23.peakBands]) {
      expect(band.x).toBeGreaterThanOrEqual(bestAt23.plotLeft);
      expect(band.width).toBeGreaterThan(0);
      expect(band.x + band.width).toBeLessThanOrEqual(bestAt23.plotRight);
    }

    // Hours 23, 0, 1 highest -> peakStartHour === 23
    const peakAt23 = buildInversionChartGeometry(makeCurve([23, 0, 1], 450, 40));
    expect(peakAt23.peakBands.length).toBeGreaterThanOrEqual(1);
    for (const band of [...peakAt23.bestBands, ...peakAt23.peakBands]) {
      expect(band.x).toBeGreaterThanOrEqual(peakAt23.plotLeft);
      expect(band.width).toBeGreaterThan(0);
      expect(band.x + band.width).toBeLessThanOrEqual(peakAt23.plotRight);
    }
  });
});

describe('SSR React markup smoke checks', () => {
  it('renders all 3 recommendation categories, semantic landmarks, and contrasting personas', () => {
    const asthmaHtml = renderToStaticMarkup(
      createElement(
        GuidanceProvider,
        {
          initialLocation: LOCATION_PRESETS[0],
          initialHousehold: DEMO_PERSONAS[0].profile,
          initialPersonaId: DEMO_PERSONAS[0].id,
          skipInitialFetch: true,
        },
        createElement(App),
      ),
    );

    expect(asthmaHtml).toContain('Skip to main content');
    expect(asthmaHtml).toContain('<header');
    expect(asthmaHtml).toContain('<nav');
    expect(asthmaHtml).toContain('<main id="main-content"');
    expect(asthmaHtml).toContain('Low-Emission Daily Routines');
    expect(asthmaHtml).toContain('Indoor Air Quality Hacks');
    expect(asthmaHtml).toContain('Sustainable Alternatives');
    expect(asthmaHtml).toContain('Direct impact:');
    expect(asthmaHtml).toContain('Delhi NCR');
    expect(asthmaHtml).toContain('<svg');
    expect(asthmaHtml).toContain('<title id="chart-svg-title">');

    const wfhHtml = renderToStaticMarkup(
      createElement(
        GuidanceProvider,
        {
          initialLocation: LOCATION_PRESETS[3],
          initialHousehold: DEMO_PERSONAS[2].profile,
          initialPersonaId: DEMO_PERSONAS[2].id,
          skipInitialFetch: true,
        },
        createElement(App),
      ),
    );

    expect(wfhHtml).toContain('London');
    expect(wfhHtml).not.toContain('Delhi NCR winter smog dispatch');
  });
});
