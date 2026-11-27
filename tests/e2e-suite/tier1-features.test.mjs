import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  LOC_DELHI_SEVERE,
  LOC_SALT_LAKE_BASIN,
  LOC_LONDON_MODERATE,
  HH_HIGH_EXPOSURE_FAMILY,
  HH_LOW_EXPOSURE_REMOTE,
  HH_SLC_ELDERLY,
  RECOMMENDATION_CATEGORIES,
  COST_TIERS,
  RISK_LEVELS,
  cloneFixture,
  uniqueName,
  assertGuidanceContract,
  assertCleanNarrative,
  groupByCategory,
} from './helpers/fixtures.mjs';
import {
  getBaseUrl,
  requestJson,
  requestText,
} from './helpers/httpClient.mjs';
import { REPO_ROOT } from './helpers/serverManager.mjs';
import {
  requireBrowserOrSkip,
  openTrackedPage,
  firstVisible,
  inspectAccessibilityStructure,
} from './helpers/browser.mjs';

describe('Tier 1: Feature Coverage (60 Opaque-Box Tests)', () => {
  // =========================================================================
  // F1: Package Identity, Health Endpoint & Local Runtime (6 tests)
  // =========================================================================

  test('T1-F1-01: package.json exists with space-free URL-friendly name "winter-smog-companion"', () => {
    const pkgPath = path.join(REPO_ROOT, 'package.json');
    assert.ok(fs.existsSync(pkgPath), `Expected package.json at ${pkgPath}`);
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    assert.equal(pkg.name, 'winter-smog-companion');
    assert.match(pkg.name, /^[a-z0-9-]+$/);
    assert.ok(!/\s/.test(pkg.name), 'package.json name must not contain spaces');
  });

  test('T1-F1-02: package.json defines required scripts and has zero native node-gyp C++ store deps', () => {
    const pkgPath = path.join(REPO_ROOT, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    assert.ok(pkg.scripts && typeof pkg.scripts === 'object', 'scripts must exist');
    for (const scriptName of ['dev', 'build', 'start', 'typecheck', 'test']) {
      assert.equal(typeof pkg.scripts[scriptName], 'string', `script '${scriptName}' must be defined`);
      assert.ok(pkg.scripts[scriptName].trim().length > 0, `script '${scriptName}' must be non-empty`);
    }
    const allDeps = {
      ...(pkg.dependencies || {}),
      ...(pkg.devDependencies || {}),
    };
    for (const forbidden of ['better-sqlite3', 'sqlite3', 'leveldown']) {
      assert.equal(allDeps[forbidden], undefined, `native C++ store dep '${forbidden}' must not be used`);
    }
  });

  test('T1-F1-03: GET /api/health returns 200 { ok: true, service: "winter-smog-companion" }', async () => {
    const res = await requestJson('/api/health');
    assert.equal(res.status, 200);
    assert.ok(res.contentType.toLowerCase().includes('application/json'));
    assert.deepEqual(res.body, { ok: true, service: 'winter-smog-companion' });
  });

  test('T1-F1-04: GET / returns 200 HTML with <title>, mount root, and zero stack traces', async () => {
    const res = await requestText('/');
    assert.equal(res.status, 200);
    assert.ok(res.contentType.toLowerCase().includes('text/html'));
    assert.match(res.text, /<title>[^<]+<\/title>/i);
    assert.ok(
      /id=["']root["']/i.test(res.text) || /<main\b/i.test(res.text),
      'HTML must include #root mount or <main>',
    );
  });

  test('T1-F1-05: Referenced local script and stylesheet bundles from GET / return 200 with non-empty content', async () => {
    const htmlRes = await requestText('/');
    assert.equal(htmlRes.status, 200);

    const scriptMatches = [...htmlRes.text.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]);
    const styleMatches = [...htmlRes.text.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]*href=["']([^"']+)["']/gi)].map((m) => m[1]);
    const hrefFirstStyleMatches = [...htmlRes.text.matchAll(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["']stylesheet["']/gi)].map((m) => m[1]);

    const localRefs = [...new Set([...scriptMatches, ...styleMatches, ...hrefFirstStyleMatches])]
      .filter((ref) => ref.startsWith('/') && !ref.startsWith('//'));

    assert.ok(localRefs.length >= 1, 'GET / HTML should reference at least one local script or stylesheet asset');
    for (const ref of localRefs) {
      const assetRes = await requestText(ref, { checkHygiene: false });
      assert.equal(assetRes.status, 200, `Asset ${ref} returned ${assetRes.status}`);
      assert.ok(assetRes.text.trim().length > 0, `Asset ${ref} must be non-empty`);
    }
  });

  test('T1-F1-06: GET /api/health responds under 2000ms and dist/client/index.html is valid if built', async () => {
    const res = await requestJson('/api/health');
    assert.equal(res.status, 200);
    assert.ok(res.durationMs < 2000, `Health check took ${res.durationMs}ms (>= 2000ms)`);

    const distHtml = path.join(REPO_ROOT, 'dist', 'client', 'index.html');
    if (fs.existsSync(distHtml)) {
      const html = fs.readFileSync(distHtml, 'utf8');
      assert.ok(html.trim().length > 0, 'dist/client/index.html must be non-empty');
      assert.match(html, /<html/i);
    }
  });

  // =========================================================================
  // F2: Location & Smog Context + AQI Lookup (6 tests)
  // =========================================================================

  test('T1-F2-01: GET /api/aqi/lookup?city=Delhi returns valid live or fallback AQI payload', async () => {
    const res = await requestJson('/api/aqi/lookup?city=Delhi');
    assert.equal(res.status, 200);
    assert.ok(['live', 'preset-fallback'].includes(res.body.source));
    assert.equal(typeof res.body.city, 'string');
    assert.ok(res.body.city.trim().length > 0);
    assert.ok(Number.isFinite(res.body.pm25) && res.body.pm25 > 0);
    assert.ok(Number.isFinite(res.body.aqi) && res.body.aqi > 0);
    assert.equal(typeof res.body.note, 'string');
    assert.ok(res.body.note.trim().length > 0);
  });

  test('T1-F2-02: GET /api/aqi/lookup?city=Salt%20Lake%20City handles URL-encoded city names', async () => {
    const res = await requestJson('/api/aqi/lookup?city=Salt%20Lake%20City');
    assert.equal(res.status, 200);
    assert.ok(['live', 'preset-fallback'].includes(res.body.source));
    assert.ok(Number.isFinite(res.body.pm25) && res.body.pm25 >= 0);
    assert.ok(Number.isFinite(res.body.aqi) && res.body.aqi >= 0);
    assert.ok(typeof res.body.city === 'string' && res.body.city.trim().length > 0);
    assert.ok(typeof res.body.note === 'string' && res.body.note.trim().length > 0);
  });

  test('T1-F2-03: POST /api/guidance supports all 4 dominantSource enums with non-empty primaryDrivers', async () => {
    const sources = ['traffic_nox', 'solid_fuel_wood_coal', 'regional_haze_biomass', 'mixed_industrial'];
    for (const dominantSource of sources) {
      const location = { ...cloneFixture(LOC_DELHI_SEVERE), dominantSource };
      const res = await requestJson('/api/guidance', {
        method: 'POST',
        body: { location, household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
      });
      assert.equal(res.status, 200, `Expected 200 for dominantSource=${dominantSource}`);
      assertGuidanceContract(res.body);
      assert.ok(res.body.situationBrief.primaryDrivers.length >= 1);
    }
  });

  test('T1-F2-04: POST /api/guidance supports all 3 inversionPattern enums with 24h hourlyCurve', async () => {
    const patterns = ['nocturnal_morning', 'persistent_basin', 'mild_stagnant'];
    for (const inversionPattern of patterns) {
      const location = { ...cloneFixture(LOC_SALT_LAKE_BASIN), inversionPattern };
      const res = await requestJson('/api/guidance', {
        method: 'POST',
        body: { location, household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
      });
      assert.equal(res.status, 200, `Expected 200 for inversionPattern=${inversionPattern}`);
      assert.equal(res.body.hourlyCurve.length, 24);
    }
  });

  test('T1-F2-05: POST /api/guidance supports all 3 sourceProvenance enums', async () => {
    for (const sourceProvenance of ['curated', 'custom', 'live']) {
      const location = { ...cloneFixture(LOC_LONDON_MODERATE), sourceProvenance };
      const res = await requestJson('/api/guidance', {
        method: 'POST',
        body: { location, household: cloneFixture(HH_LOW_EXPOSURE_REMOTE) },
      });
      assert.equal(res.status, 200, `Expected 200 for sourceProvenance=${sourceProvenance}`);
      assertGuidanceContract(res.body);
    }
  });

  test('T1-F2-06: Contrasting locations (Delhi severe vs London moderate) produce distinct exposure & diagnoses', async () => {
    const [delhiRes, londonRes] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_DELHI_SEVERE), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_LONDON_MODERATE), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
      }),
    ]);

    assert.equal(delhiRes.status, 200);
    assert.equal(londonRes.status, 200);
    assertGuidanceContract(delhiRes.body);
    assertGuidanceContract(londonRes.body);

    assert.ok(delhiRes.body.baseline.inhaledPm25UgDay > londonRes.body.baseline.inhaledPm25UgDay);
    assert.ok(delhiRes.body.baseline.indoorPm25UgM3 > londonRes.body.baseline.indoorPm25UgM3);
    assert.notEqual(delhiRes.body.situationBrief.diagnosis, londonRes.body.situationBrief.diagnosis);
  });

  // =========================================================================
  // F3: Household & Lifestyle Intake Model & Validation (6 tests)
  // =========================================================================

  test('T1-F3-01: Vulnerable family profile returns >= 3 tailored recommendations and detailed diagnosis', async () => {
    const res = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: cloneFixture(LOC_SALT_LAKE_BASIN), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
    });
    assert.equal(res.status, 200);
    assertGuidanceContract(res.body);
    assert.ok(res.body.recommendations.length >= 3);
    assert.ok(res.body.situationBrief.diagnosis.length > 20);
  });

  test('T1-F3-02: Commute modes (car_solo > electric_metro_rail > remote_wfh) produce decreasing baseline CO2e', async () => {
    const base = cloneFixture(HH_HIGH_EXPOSURE_FAMILY);
    const [carRes, metroRes, wfhRes] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: {
          location: cloneFixture(LOC_SALT_LAKE_BASIN),
          household: { ...base, commuteMode: 'car_solo', commuteKmOneWay: 18, scheduleFlexibility: 'fixed_peak' },
        },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: {
          location: cloneFixture(LOC_SALT_LAKE_BASIN),
          household: { ...base, commuteMode: 'electric_metro_rail', commuteKmOneWay: 18, scheduleFlexibility: 'flexible_offpeak' },
        },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: {
          location: cloneFixture(LOC_SALT_LAKE_BASIN),
          household: { ...base, commuteMode: 'remote_wfh', commuteKmOneWay: 0, scheduleFlexibility: 'remote_capable' },
        },
      }),
    ]);

    assert.equal(carRes.status, 200);
    assert.equal(metroRes.status, 200);
    assert.equal(wfhRes.status, 200);

    assert.ok(carRes.body.baseline.householdCo2eKgDay > metroRes.body.baseline.householdCo2eKgDay);
    assert.ok(metroRes.body.baseline.householdCo2eKgDay > wfhRes.body.baseline.householdCo2eKgDay);
  });

  test('T1-F3-03: Solid fuel heating & biomass cooking without exhaust yields higher indoor PM2.5 & household emissions than electric', async () => {
    const base = cloneFixture(HH_HIGH_EXPOSURE_FAMILY);
    const [solidRes, electricRes] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: {
          location: cloneFixture(LOC_LONDON_MODERATE),
          household: {
            ...base,
            heatingFuel: 'wood_fireplace_stove',
            cookingFuel: 'solid_biomass',
            kitchenExhaust: 'none',
          },
        },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: {
          location: cloneFixture(LOC_LONDON_MODERATE),
          household: {
            ...base,
            heatingFuel: 'electric_heat_pump',
            cookingFuel: 'induction_electric',
            kitchenExhaust: 'ducted_hood',
          },
        },
      }),
    ]);

    assert.equal(solidRes.status, 200);
    assert.equal(electricRes.status, 200);
    assert.ok(solidRes.body.baseline.indoorPm25UgM3 > electricRes.body.baseline.indoorPm25UgM3);
    assert.ok(solidRes.body.baseline.householdPm25GramsDay > electricRes.body.baseline.householdPm25GramsDay);
  });

  test('T1-F3-04: Older leaky house without filtration yields higher indoor PM2.5 than modern sealed home with MERV13', async () => {
    const base = cloneFixture(HH_HIGH_EXPOSURE_FAMILY);
    const [leakyRes, sealedRes] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: {
          location: cloneFixture(LOC_DELHI_SEVERE),
          household: { ...base, housingType: 'older_leaky_house', filtration: 'none' },
        },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: {
          location: cloneFixture(LOC_DELHI_SEVERE),
          household: { ...base, housingType: 'modern_sealed_home', filtration: 'central_merv13' },
        },
      }),
    ]);

    assert.equal(leakyRes.status, 200);
    assert.equal(sealedRes.status, 200);
    assert.ok(leakyRes.body.baseline.indoorPm25UgM3 > sealedRes.body.baseline.indoorPm25UgM3);
  });

  test('T1-F3-05: All 3 budgetTier values return 200 with recommendations covering all 3 categories', async () => {
    for (const budgetTier of COST_TIERS) {
      const res = await requestJson('/api/guidance', {
        method: 'POST',
        body: {
          location: cloneFixture(LOC_SALT_LAKE_BASIN),
          household: { ...cloneFixture(HH_HIGH_EXPOSURE_FAMILY), budgetTier },
        },
      });
      assert.equal(res.status, 200, `Expected 200 for budgetTier=${budgetTier}`);
      assertGuidanceContract(res.body);
    }
  });

  test('T1-F3-06: Optional customNotes string is accepted cleanly by POST /api/guidance', async () => {
    const res = await requestJson('/api/guidance', {
      method: 'POST',
      body: {
        location: cloneFixture(LOC_DELHI_SEVERE),
        household: {
          ...cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
          customNotes: 'Infant naps 1pm-3pm in street-facing room',
        },
      },
    });
    assert.equal(res.status, 200);
    assertGuidanceContract(res.body);
  });

  // =========================================================================
  // F4: Exposure Physics, 24h Inversion Curve & Impact Metrics (6 tests)
  // =========================================================================

  test('T1-F4-01: hourlyCurve contains 24 unique hours (0..23) with valid labels, finite PM2.5, and riskLevel', async () => {
    const res = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: cloneFixture(LOC_DELHI_SEVERE), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
    });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.hourlyCurve) && res.body.hourlyCurve.length === 24);
    const hours = new Set();
    for (const pt of res.body.hourlyCurve) {
      hours.add(pt.hour);
      assert.equal(typeof pt.label, 'string');
      assert.ok(pt.label.trim().length > 0);
      assert.ok(Number.isFinite(pt.outdoorPm25) && pt.outdoorPm25 >= 0);
      assert.ok(RISK_LEVELS.includes(pt.riskLevel));
    }
    assert.equal(hours.size, 24);
  });

  test('T1-F4-02: nocturnal_morning inversion peaks overnight/morning vs afternoon while persistent_basin stays elevated', async () => {
    const [delhiRes, slcRes] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_DELHI_SEVERE), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_SALT_LAKE_BASIN), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
      }),
    ]);

    assert.equal(delhiRes.status, 200);
    assert.equal(slcRes.status, 200);

    const nocturnalHours = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 20, 21, 22, 23]);
    const afternoonHours = new Set([13, 14, 15, 16]);
    const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;

    const delhiNight = avg(delhiRes.body.hourlyCurve.filter((p) => nocturnalHours.has(p.hour)).map((p) => p.outdoorPm25));
    const delhiAfternoon = avg(delhiRes.body.hourlyCurve.filter((p) => afternoonHours.has(p.hour)).map((p) => p.outdoorPm25));
    assert.ok(delhiNight > delhiAfternoon, `Expected nocturnal_morning avg (${delhiNight}) > afternoon (${delhiAfternoon})`);

    const slcAfternoon = avg(slcRes.body.hourlyCurve.filter((p) => afternoonHours.has(p.hour)).map((p) => p.outdoorPm25));
    assert.ok(slcAfternoon > 0, 'persistent_basin afternoon PM2.5 must remain positive');
  });

  test('T1-F4-03: situationBrief contains non-empty windows (best != peak) and primaryDrivers', async () => {
    const res = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: cloneFixture(LOC_DELHI_SEVERE), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
    });
    assert.equal(res.status, 200);
    const brief = res.body.situationBrief;
    assertCleanNarrative(brief.headline, 'headline');
    assertCleanNarrative(brief.diagnosis, 'diagnosis');
    assertCleanNarrative(brief.bestOutdoorWindow, 'bestOutdoorWindow');
    assertCleanNarrative(brief.peakRiskWindow, 'peakRiskWindow');
    assert.notEqual(brief.bestOutdoorWindow, brief.peakRiskWindow);
    assert.ok(Array.isArray(brief.primaryDrivers) && brief.primaryDrivers.length >= 1);
  });

  test('T1-F4-04: baseline inhaled and indoor PM2.5 strictly increase from pm25=40 to pm25=300', async () => {
    const hh = cloneFixture(HH_HIGH_EXPOSURE_FAMILY);
    const [lowRes, highRes] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: { ...cloneFixture(LOC_LONDON_MODERATE), pm25: 40, aqi: 112 }, household: hh },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: { ...cloneFixture(LOC_LONDON_MODERATE), pm25: 300, aqi: 350 }, household: hh },
      }),
    ]);

    assert.equal(lowRes.status, 200);
    assert.equal(highRes.status, 200);
    for (const body of [lowRes.body, highRes.body]) {
      for (const key of ['inhaledPm25UgDay', 'indoorPm25UgM3', 'householdPm25GramsDay', 'householdCo2eKgDay']) {
        assert.ok(Number.isFinite(body.baseline[key]) && body.baseline[key] >= 0, `baseline.${key} invalid`);
      }
    }
    assert.ok(highRes.body.baseline.inhaledPm25UgDay > lowRes.body.baseline.inhaledPm25UgDay);
    assert.ok(highRes.body.baseline.indoorPm25UgM3 > lowRes.body.baseline.indoorPm25UgM3);
  });

  test('T1-F4-05: providerMeta includes valid engine enum and ISO generatedAt timestamp', async () => {
    const res = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: cloneFixture(LOC_DELHI_SEVERE), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
    });
    assert.equal(res.status, 200);
    assert.ok(['local-reasoning', 'live-llm'].includes(res.body.providerMeta.engine));
    assert.ok(Number.isFinite(Date.parse(res.body.providerMeta.generatedAt)));
  });

  test('T1-F4-06: selectedActionIds: [] yields afterSelection equal to baseline with zero reductions', async () => {
    const res = await requestJson('/api/guidance', {
      method: 'POST',
      body: {
        location: cloneFixture(LOC_DELHI_SEVERE),
        household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
        selectedActionIds: [],
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.afterSelection.inhaledPm25UgDay, res.body.baseline.inhaledPm25UgDay);
    assert.equal(res.body.afterSelection.indoorPm25UgM3, res.body.baseline.indoorPm25UgM3);
    assert.equal(res.body.afterSelection.inhaledReductionPct, 0);
    assert.equal(res.body.afterSelection.avoidedPm25GramsDay, 0);
    assert.equal(res.body.afterSelection.avoidedCo2eKgDay, 0);
  });

  // =========================================================================
  // F5: 3-Category Tailored Recommendations & Direct Impact Explanations (6 tests)
  // =========================================================================

  test('T1-F5-01: recommendations include >= 1 item in every required category', async () => {
    const res = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: cloneFixture(LOC_SALT_LAKE_BASIN), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
    });
    assert.equal(res.status, 200);
    const byCat = groupByCategory(res.body.recommendations);
    for (const cat of RECOMMENDATION_CATEGORIES) {
      assert.ok(byCat.get(cat).length >= 1, `Missing recommendation for category ${cat}`);
    }
  });

  test('T1-F5-02: Every recommendation item satisfies structural schema contract', async () => {
    const res = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: cloneFixture(LOC_DELHI_SEVERE), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
    });
    assert.equal(res.status, 200);
    for (const item of res.body.recommendations) {
      assert.ok(typeof item.id === 'string' && item.id.trim().length > 0);
      assert.ok(typeof item.title === 'string' && item.title.trim().length > 0);
      assert.ok(typeof item.summary === 'string' && item.summary.trim().length > 0);
      assert.ok(typeof item.timingOrTrigger === 'string' && item.timingOrTrigger.trim().length > 0);
      assert.ok(typeof item.feasibilityTag === 'string' && item.feasibilityTag.trim().length > 0);
      assert.ok(COST_TIERS.includes(item.costTier));
      assert.ok(Array.isArray(item.steps) && item.steps.length >= 1);
    }
  });

  test('T1-F5-03: Every recommendation includes finite directImpact metrics and causalExplanation >= 20 chars', async () => {
    const res = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: cloneFixture(LOC_DELHI_SEVERE), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
    });
    assert.equal(res.status, 200);
    for (const item of res.body.recommendations) {
      const d = item.directImpact;
      assert.ok(Number.isFinite(d.inhaledPm25ReductionPct) && d.inhaledPm25ReductionPct >= 0);
      assert.ok(Number.isFinite(d.inhaledPm25SavedUgDay) && d.inhaledPm25SavedUgDay >= 0);
      assert.ok(Number.isFinite(d.indoorPm25AfterUgM3) && d.indoorPm25AfterUgM3 >= 0);
      assert.ok(Number.isFinite(d.avoidedPm25GramsDay) && d.avoidedPm25GramsDay >= 0);
      assert.ok(Number.isFinite(d.avoidedCo2eKgDay) && d.avoidedCo2eKgDay >= 0);
      assert.equal(typeof d.causalExplanation, 'string');
      assert.ok(d.causalExplanation.trim().length >= 20, 'causalExplanation must be >= 20 chars');
    }
  });

  test('T1-F5-04: Contrasting location+household profiles yield distinct recommendation content & causal explanations', async () => {
    const [resA, resB] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_DELHI_SEVERE), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_LONDON_MODERATE), household: cloneFixture(HH_LOW_EXPOSURE_REMOTE) },
      }),
    ]);

    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    const sigA = resA.body.recommendations.map((r) => `${r.id}|${r.title}|${r.directImpact.causalExplanation}`).join('||');
    const sigB = resB.body.recommendations.map((r) => `${r.id}|${r.title}|${r.directImpact.causalExplanation}`).join('||');
    assert.notEqual(sigA, sigB);
  });

  test('T1-F5-05: Recommendation IDs returned by POST /api/guidance are strictly unique', async () => {
    const res = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: cloneFixture(LOC_DELHI_SEVERE), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
    });
    assert.equal(res.status, 200);
    const ids = res.body.recommendations.map((r) => r.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  test('T1-F5-06: situationBrief and all recommendation texts are free of template leakage', async () => {
    const res = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: cloneFixture(LOC_SALT_LAKE_BASIN), household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY) },
    });
    assert.equal(res.status, 200);
    assertGuidanceContract(res.body);
  });

  // =========================================================================
  // F6: What-If Action Selection & Live Re-Computation (6 tests)
  // =========================================================================

  test('T1-F6-01: Selecting a positive-impact action reduces afterSelection.inhaledPm25UgDay below baseline', async () => {
    const initial = await requestJson('/api/guidance', {
      method: 'POST',
      body: {
        location: cloneFixture(LOC_DELHI_SEVERE),
        household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
        selectedActionIds: [],
      },
    });
    assert.equal(initial.status, 200);
    const candidate = initial.body.recommendations.find((r) => r.directImpact.inhaledPm25SavedUgDay > 0) ||
      initial.body.recommendations[0];
    assert.ok(candidate, 'Expected at least one recommendation');

    const updated = await requestJson('/api/guidance', {
      method: 'POST',
      body: {
        location: cloneFixture(LOC_DELHI_SEVERE),
        household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
        selectedActionIds: [candidate.id],
      },
    });
    assert.equal(updated.status, 200);
    assert.ok(updated.body.afterSelection.inhaledPm25UgDay < updated.body.baseline.inhaledPm25UgDay);
    assert.ok(updated.body.afterSelection.inhaledReductionPct > 0);
  });

  test('T1-F6-02: Selecting 1 action from all 3 categories provides >= reduction than single action', async () => {
    const baseReq = {
      location: cloneFixture(LOC_DELHI_SEVERE),
      household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
    };
    const initial = await requestJson('/api/guidance', {
      method: 'POST',
      body: { ...baseReq, selectedActionIds: [] },
    });
    const byCat = groupByCategory(initial.body.recommendations);
    const r1 = byCat.get('low_emission_routine')[0];
    const r2 = byCat.get('indoor_air_hack')[0];
    const r3 = byCat.get('sustainable_alternative')[0];

    const [singleRes, multiRes] = await Promise.all([
      requestJson('/api/guidance', { method: 'POST', body: { ...baseReq, selectedActionIds: [r1.id] } }),
      requestJson('/api/guidance', { method: 'POST', body: { ...baseReq, selectedActionIds: [r1.id, r2.id, r3.id] } }),
    ]);

    assert.equal(singleRes.status, 200);
    assert.equal(multiRes.status, 200);
    assert.ok(multiRes.body.afterSelection.inhaledReductionPct >= singleRes.body.afterSelection.inhaledReductionPct);
    assert.ok(multiRes.body.afterSelection.inhaledPm25UgDay <= singleRes.body.afterSelection.inhaledPm25UgDay);
  });

  test('T1-F6-03: Selecting an indoor_air_hack reduces or maintains indoorPm25UgM3 <= baseline', async () => {
    const baseReq = {
      location: cloneFixture(LOC_DELHI_SEVERE),
      household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
    };
    const initial = await requestJson('/api/guidance', {
      method: 'POST',
      body: { ...baseReq, selectedActionIds: [] },
    });
    const iaq = initial.body.recommendations.find((r) => r.category === 'indoor_air_hack');
    assert.ok(iaq);

    const updated = await requestJson('/api/guidance', {
      method: 'POST',
      body: { ...baseReq, selectedActionIds: [iaq.id] },
    });
    assert.equal(updated.status, 200);
    assert.ok(updated.body.afterSelection.indoorPm25UgM3 <= updated.body.baseline.indoorPm25UgM3);
  });

  test('T1-F6-04: Selecting an emission-reducing routine/alternative yields positive avoided PM2.5 or CO2e', async () => {
    const baseReq = {
      location: cloneFixture(LOC_DELHI_SEVERE),
      household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
    };
    const initial = await requestJson('/api/guidance', {
      method: 'POST',
      body: { ...baseReq, selectedActionIds: [] },
    });
    const emitterAction =
      initial.body.recommendations.find(
        (r) =>
          (r.category === 'low_emission_routine' || r.category === 'sustainable_alternative') &&
          (r.directImpact.avoidedPm25GramsDay > 0 || r.directImpact.avoidedCo2eKgDay > 0),
      ) || initial.body.recommendations.find((r) => r.category === 'low_emission_routine');

    const updated = await requestJson('/api/guidance', {
      method: 'POST',
      body: { ...baseReq, selectedActionIds: [emitterAction.id] },
    });
    assert.equal(updated.status, 200);
    assert.ok(updated.body.afterSelection.avoidedPm25GramsDay >= 0);
    assert.ok(updated.body.afterSelection.avoidedCo2eKgDay >= 0);
    assert.ok(
      updated.body.afterSelection.avoidedPm25GramsDay > 0 ||
        updated.body.afterSelection.avoidedCo2eKgDay > 0,
      'Expected positive avoided PM2.5 or avoided CO2e',
    );
  });

  test('T1-F6-05: Response selectedActionIds echoes requested selected IDs', async () => {
    const baseReq = {
      location: cloneFixture(LOC_DELHI_SEVERE),
      household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
    };
    const initial = await requestJson('/api/guidance', {
      method: 'POST',
      body: { ...baseReq, selectedActionIds: [] },
    });
    const chosen = initial.body.recommendations.slice(0, 2).map((r) => r.id);

    const updated = await requestJson('/api/guidance', {
      method: 'POST',
      body: { ...baseReq, selectedActionIds: chosen },
    });
    assert.equal(updated.status, 200);
    for (const id of chosen) {
      assert.ok(updated.body.selectedActionIds.includes(id), `Expected selectedActionIds to contain ${id}`);
    }
  });

  test('T1-F6-06: Browser What-If action toggle updates displayed impact telemetry with zero errors', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      const toggleCandidate = await firstVisible(tracked.page, [
        tracked.page.locator('[role="tabpanel"] input[type="checkbox"]'),
        tracked.page.locator('[role="tabpanel"] [role="checkbox"]'),
        tracked.page.locator('[role="tabpanel"] button[aria-pressed]'),
        tracked.page.locator('button[aria-pressed]'),
        tracked.page.locator('[role="switch"]'),
        tracked.page.locator('main input[type="checkbox"]').last(),
      ]);
      assert.ok(toggleCandidate, 'Expected an interactive What-If recommendation toggle in the UI');

      const beforeText = await tracked.page.locator('main').innerText();
      await toggleCandidate.click();
      await tracked.page.waitForTimeout(500);
      const afterText = await tracked.page.locator('main').innerText();

      assert.notEqual(afterText, beforeText, 'Expected DOM exposure telemetry or selection state to change after toggle');
      assert.doesNotMatch(afterText, /\bNaN\b/);
      tracked.assertCleanTelemetry('T1-F6-06');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  // =========================================================================
  // F7: Grounded "Ask the Assistant" Q&A (6 tests)
  // =========================================================================

  test('T1-F7-01: POST /api/assistant returns 200 grounded answer, followUpSuggestions, and providerMeta', async () => {
    const res = await requestJson('/api/assistant', {
      method: 'POST',
      body: {
        question: 'When is the safest time today to walk outside?',
        location: cloneFixture(LOC_DELHI_SEVERE),
        household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
        activeActionIds: [],
      },
    });
    assert.equal(res.status, 200);
    assertCleanNarrative(res.body.answer, 'assistant.answer');
    assert.ok(res.body.answer.trim().length >= 30);
    assert.ok(Array.isArray(res.body.followUpSuggestions));
    assert.ok(['local-reasoning', 'live-llm'].includes(res.body.providerMeta.engine));
  });

  test('T1-F7-02: POST /api/assistant grounds answer in wood fireplace & indoor air context', async () => {
    const res = await requestJson('/api/assistant', {
      method: 'POST',
      body: {
        question: 'How does our wood fireplace affect indoor air?',
        location: cloneFixture(LOC_DELHI_SEVERE),
        household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
        activeActionIds: [],
      },
    });
    assert.equal(res.status, 200);
    assertCleanNarrative(res.body.answer, 'assistant.answer');
    assert.match(res.body.answer, /wood|fireplace|indoor|pm2\.?5|filtration|ventilation|smoke|heating/i);
  });

  test('T1-F7-03: POST /api/assistant provides non-empty followUpSuggestions and valid impactHighlight if present', async () => {
    const res = await requestJson('/api/assistant', {
      method: 'POST',
      body: {
        question: 'How can we reduce indoor PM2.5 tonight for our family?',
        location: cloneFixture(LOC_SALT_LAKE_BASIN),
        household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
        activeActionIds: [],
      },
    });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.followUpSuggestions) && res.body.followUpSuggestions.length >= 1);
    for (const s of res.body.followUpSuggestions) {
      assertCleanNarrative(s, 'followUpSuggestion');
    }
    if (res.body.impactHighlight !== undefined && res.body.impactHighlight !== null) {
      assertCleanNarrative(res.body.impactHighlight.metric, 'impactHighlight.metric');
      assertCleanNarrative(res.body.impactHighlight.delta, 'impactHighlight.delta');
      assertCleanNarrative(res.body.impactHighlight.explanation, 'impactHighlight.explanation');
    }
  });

  test('T1-F7-04: POST /api/assistant supports multi-turn conversation history', async () => {
    const res = await requestJson('/api/assistant', {
      method: 'POST',
      body: {
        question: 'What should we do first tonight before bedtime?',
        location: cloneFixture(LOC_DELHI_SEVERE),
        household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
        activeActionIds: [],
        history: [
          { role: 'user', content: 'How severe is PM2.5 right now?' },
          { role: 'assistant', content: 'Outdoor PM2.5 is severe at 290 ug/m3 with nocturnal inversion trapping emissions.' },
        ],
      },
    });
    assert.equal(res.status, 200);
    assertCleanNarrative(res.body.answer, 'assistant.answer');
  });

  test('T1-F7-05: POST /api/assistant adapts answers across contrasting Delhi vs London profiles', async () => {
    const question = 'What is our biggest exposure lever?';
    const [resA, resB] = await Promise.all([
      requestJson('/api/assistant', {
        method: 'POST',
        body: {
          question,
          location: cloneFixture(LOC_DELHI_SEVERE),
          household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
          activeActionIds: [],
        },
      }),
      requestJson('/api/assistant', {
        method: 'POST',
        body: {
          question,
          location: cloneFixture(LOC_LONDON_MODERATE),
          household: cloneFixture(HH_LOW_EXPOSURE_REMOTE),
          activeActionIds: [],
        },
      }),
    ]);

    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    assert.notEqual(resA.body.answer, resB.body.answer);
  });

  test('T1-F7-06: Browser Ask the Assistant drawer renders grounded reply in aria-live region', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      const openBtn = await firstVisible(tracked.page, [
        tracked.page.getByRole('button', { name: /ask.*assistant|assistant/i }),
        tracked.page.getByRole('tab', { name: /assistant/i }),
      ]);
      if (openBtn) {
        await openBtn.click();
      }

      const input = await firstVisible(tracked.page, [
        tracked.page.getByLabel(/ask|question|message|prompt/i),
        tracked.page.locator('textarea'),
        tracked.page.locator('input[placeholder*="ask" i], input[placeholder*="question" i]'),
      ]);

      if (input) {
        await input.fill('When is the safest outdoor window today?');
        const submitBtn = await firstVisible(tracked.page, [
          tracked.page.getByRole('button', { name: /send|ask|submit/i }),
        ]);
        assert.ok(submitBtn, 'Expected submit button for Assistant question');
        await submitBtn.click();
      } else {
        // Fallback: click a suggested prompt button inside the assistant drawer
        const promptBtn = await firstVisible(tracked.page, [
          tracked.page.locator('[aria-live] button, [role="dialog"] button').filter({ hasText: /\?/ }),
        ]);
        assert.ok(promptBtn, 'Expected assistant input or suggested prompt button');
        await promptBtn.click();
      }

      await tracked.page.waitForFunction(
        () => {
          const liveRegions = Array.from(document.querySelectorAll('[aria-live="polite"], [aria-live]'));
          return liveRegions.some((el) => (el.textContent || '').trim().length > 25);
        },
        { timeout: 10000 },
      );

      tracked.assertCleanTelemetry('T1-F7-06');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  // =========================================================================
  // F8: Community Smog Hubs & N-Household Collective Impact (6 tests)
  // =========================================================================

  let createdHubT1 = null;

  test('T1-F8-01: GET /api/community/hubs returns seeded hubs list', async () => {
    const res = await requestJson('/api/community/hubs');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.hubs) && res.body.hubs.length >= 1);
    for (const hub of res.body.hubs) {
      assert.ok(typeof hub.id === 'string' && hub.id.length > 0);
      assert.ok(typeof hub.name === 'string' && hub.name.length > 0);
      assert.ok(typeof hub.city === 'string' && hub.city.length > 0);
      assert.ok(typeof hub.neighborhood === 'string' && hub.neighborhood.length > 0);
      assert.ok(Number.isFinite(hub.householdsParticipating) && hub.householdsParticipating > 0);
    }
  });

  test('T1-F8-02: POST /api/community/hubs creates a hub and returns 201', async () => {
    const hubName = uniqueName('t1', 'Cedar-Hub');
    const res = await requestJson('/api/community/hubs', {
      method: 'POST',
      body: {
        name: hubName,
        city: 'Salt Lake City',
        neighborhood: 'Sugar House',
        householdsParticipating: 50,
        focusTags: ['no-idling', 'hepa-lending'],
        location: cloneFixture(LOC_SALT_LAKE_BASIN),
        selectedPlaybookIds: [],
      },
    });
    assert.equal(res.status, 201);
    assert.ok(res.body.hub && typeof res.body.hub.id === 'string' && res.body.hub.id.length > 0);
    assert.equal(res.body.hub.name, hubName);
    createdHubT1 = res.body.hub;
  });

  test('T1-F8-03: GET /api/community/hubs returns the newly created hub with matching fields', async () => {
    if (!createdHubT1) {
      const hubName = uniqueName('t1', 'Cedar-Hub-Fallback');
      const createRes = await requestJson('/api/community/hubs', {
        method: 'POST',
        body: {
          name: hubName,
          city: 'Salt Lake City',
          neighborhood: 'Sugar House',
          householdsParticipating: 50,
          focusTags: ['no-idling'],
          location: cloneFixture(LOC_SALT_LAKE_BASIN),
          selectedPlaybookIds: [],
        },
      });
      assert.equal(createRes.status, 201);
      createdHubT1 = createRes.body.hub;
    }

    const res = await requestJson('/api/community/hubs');
    assert.equal(res.status, 200);
    const found = res.body.hubs.find((h) => h.id === createdHubT1.id);
    assert.ok(found, `Created hub ${createdHubT1.id} not found in GET /api/community/hubs`);
    assert.equal(found.householdsParticipating, 50);
    assert.equal(found.neighborhood, 'Sugar House');
  });

  test('T1-F8-04: Browser Community Hub N-household slider scales collective avoided impact strictly upward', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      const communityNav = await firstVisible(tracked.page, [
        tracked.page.getByRole('button', { name: /community|hub/i }),
        tracked.page.getByRole('link', { name: /community|hub/i }),
        tracked.page.getByRole('tab', { name: /community|hub/i }),
      ]);
      assert.ok(communityNav, 'Expected Community Hub navigation button/tab');
      await communityNav.click();
      await tracked.page.waitForTimeout(300);

      const slider = await firstVisible(tracked.page, [
        tracked.page.locator('input[type="range"]'),
        tracked.page.getByLabel(/households/i),
      ]);
      assert.ok(slider, 'Expected N-household slider or input in Community Hub view');

      const setSliderValue = async (val) => {
        await slider.evaluate((el, v) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, String(v));
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }, val);
        await tracked.page.waitForTimeout(200);
      };

      const extractNums = (txt) =>
        (txt.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((n) => Number.isFinite(n));

      await setSliderValue(10);
      const lowText = await tracked.page.locator('main').innerText();
      await setSliderValue(200);
      const highText = await tracked.page.locator('main').innerText();

      assert.notEqual(highText, lowText, 'Expected collective impact display to update when N changes');
      const lowSum = extractNums(lowText).reduce((a, b) => a + b, 0);
      const highSum = extractNums(highText).reduce((a, b) => a + b, 0);
      assert.ok(highSum > lowSum, `Expected collective numeric impact at N=200 (${highSum}) > N=10 (${lowSum})`);
      tracked.assertCleanTelemetry('T1-F8-04');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  test('T1-F8-05: Browser Create Community Hub form persists hub across page reload', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    const uiHubName = uniqueName('t1', 'UI-Hub');
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      const openCommunity = async () => {
        const nav = await firstVisible(tracked.page, [
          tracked.page.getByRole('button', { name: /community|hub/i }),
          tracked.page.getByRole('link', { name: /community|hub/i }),
          tracked.page.getByRole('tab', { name: /community|hub/i }),
        ]);
        assert.ok(nav, 'Expected Community Hub navigation control');
        await nav.click();
        await tracked.page.waitForTimeout(300);
      };

      await openCommunity();

      const nameInput = await firstVisible(tracked.page, [
        tracked.page.getByLabel(/hub name|circle name|name/i),
        tracked.page.locator('input[name*="name" i]'),
      ]);
      assert.ok(nameInput, 'Expected Hub Name input');
      await nameInput.fill(uiHubName);

      const cityInput = await firstVisible(tracked.page, [
        tracked.page.getByLabel(/city/i),
        tracked.page.locator('input[name*="city" i]'),
      ]);
      if (cityInput) await cityInput.fill('Salt Lake City');

      const neighborhoodInput = await firstVisible(tracked.page, [
        tracked.page.getByLabel(/neighborhood|district|area/i),
        tracked.page.locator('input[name*="neighborhood" i]'),
      ]);
      if (neighborhoodInput) await neighborhoodInput.fill('Avenues');

      const countInput = await firstVisible(tracked.page, [
        tracked.page.getByLabel(/participating|households/i).locator('xpath=self::input[@type="number"]'),
        tracked.page.locator('input[type="number"][name*="household" i]'),
      ]);
      if (countInput) await countInput.fill('45');

      const submitBtn = await firstVisible(tracked.page, [
        tracked.page.getByRole('button', { name: /create hub|create.*circle|add hub|launch hub|submit/i }),
      ]);
      assert.ok(submitBtn, 'Expected Create Hub submit button');
      await submitBtn.click();

      await tracked.page.getByText(uiHubName).waitFor({ state: 'visible', timeout: 8000 });

      await tracked.page.reload({ waitUntil: 'networkidle' });
      await tracked.waitForAppReady();
      await openCommunity();

      await tracked.page.getByText(uiHubName).waitFor({ state: 'visible', timeout: 8000 });
      tracked.assertCleanTelemetry('T1-F8-05');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  test('T1-F8-06: Creating two hubs in distinct cities preserves separate IDs and city contexts', async () => {
    const delhiName = uniqueName('t1', 'Delhi-Hub');
    const londonName = uniqueName('t1', 'London-Hub');

    const [resA, resB] = await Promise.all([
      requestJson('/api/community/hubs', {
        method: 'POST',
        body: {
          name: delhiName,
          city: 'Delhi NCR',
          neighborhood: 'Anand Vihar',
          householdsParticipating: 80,
          focusTags: ['biomass-curtailment'],
          location: cloneFixture(LOC_DELHI_SEVERE),
          selectedPlaybookIds: [],
        },
      }),
      requestJson('/api/community/hubs', {
        method: 'POST',
        body: {
          name: londonName,
          city: 'London',
          neighborhood: 'Tower Hamlets',
          householdsParticipating: 35,
          focusTags: ['school-streets'],
          location: cloneFixture(LOC_LONDON_MODERATE),
          selectedPlaybookIds: [],
        },
      }),
    ]);

    assert.equal(resA.status, 201);
    assert.equal(resB.status, 201);
    assert.notEqual(resA.body.hub.id, resB.body.hub.id);

    const listRes = await requestJson('/api/community/hubs');
    assert.equal(listRes.status, 200);
    const hubA = listRes.body.hubs.find((h) => h.id === resA.body.hub.id);
    const hubB = listRes.body.hubs.find((h) => h.id === resB.body.hub.id);
    assert.equal(hubA?.city, 'Delhi NCR');
    assert.equal(hubB?.city, 'London');
  });

  // =========================================================================
  // F9: Shareable Plans (API Persistence, Short ID, URL & Round-Trip) (6 tests)
  // =========================================================================

  let savedPlanIdT1 = null;

  test('T1-F9-01: POST /api/plans returns 201 with id, sharePath, and plan', async () => {
    const title = uniqueName('t1', 'Winter-Plan');
    const res = await requestJson('/api/plans', {
      method: 'POST',
      body: {
        title,
        location: cloneFixture(LOC_DELHI_SEVERE),
        household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
        selectedActionIds: [],
      },
    });
    assert.equal(res.status, 201);
    assert.ok(typeof res.body.id === 'string' && res.body.id.length > 0);
    assert.ok(typeof res.body.sharePath === 'string' && res.body.sharePath.includes(res.body.id));
    assert.equal(res.body.plan.title, title);
    savedPlanIdT1 = res.body.id;
  });

  test('T1-F9-02: GET /api/plans/:id returns 200 with full saved location and household', async () => {
    if (!savedPlanIdT1) {
      const create = await requestJson('/api/plans', {
        method: 'POST',
        body: {
          title: uniqueName('t1', 'Winter-Plan-Fallback'),
          location: cloneFixture(LOC_DELHI_SEVERE),
          household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
          selectedActionIds: [],
        },
      });
      savedPlanIdT1 = create.body.id;
    }

    const res = await requestJson(`/api/plans/${savedPlanIdT1}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.plan.id, savedPlanIdT1);
    assert.equal(res.body.plan.location.city, 'Delhi NCR');
    assert.equal(res.body.plan.household.commuteMode, 'car_solo');
  });

  test('T1-F9-03: POST /api/plans linked to hubId with selectedActionIds persists both fields', async () => {
    const hubsRes = await requestJson('/api/community/hubs');
    const hubId = hubsRes.body.hubs[0].id;
    const guidance = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: cloneFixture(LOC_SALT_LAKE_BASIN), household: cloneFixture(HH_SLC_ELDERLY) },
    });
    const selectedActionIds = guidance.body.recommendations.slice(0, 2).map((r) => r.id);

    const createRes = await requestJson('/api/plans', {
      method: 'POST',
      body: {
        title: uniqueName('t1', 'HubLinked-Plan'),
        location: cloneFixture(LOC_SALT_LAKE_BASIN),
        household: cloneFixture(HH_SLC_ELDERLY),
        selectedActionIds,
        hubId,
      },
    });
    assert.equal(createRes.status, 201);

    const getRes = await requestJson(`/api/plans/${createRes.body.id}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.plan.hubId, hubId);
    assert.deepEqual(getRes.body.plan.selectedActionIds, selectedActionIds);
  });

  test('T1-F9-04: Browser navigating to /plan/:id hydrates saved Salt Lake City plan cleanly', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const createRes = await requestJson('/api/plans', {
      method: 'POST',
      body: {
        title: uniqueName('t1', 'ShortRoute'),
        location: cloneFixture(LOC_SALT_LAKE_BASIN),
        household: cloneFixture(HH_HIGH_EXPOSURE_FAMILY),
        selectedActionIds: [],
      },
    });
    assert.equal(createRes.status, 201);

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    try {
      await tracked.page.goto(`${getBaseUrl()}/plan/${createRes.body.id}`, { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      await tracked.page.waitForFunction(
        () => /Salt Lake City/i.test(document.body.innerText || ''),
        { timeout: 10000 },
      );
      tracked.assertCleanTelemetry('T1-F9-04');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  test('T1-F9-05: Browser Share Plan modal opens showing share URL, Markdown brief, and export/print controls', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      const shareBtn = await firstVisible(tracked.page, [
        tracked.page.getByRole('button', { name: /share/i }),
      ]);
      assert.ok(shareBtn, 'Expected Share Plan button');
      await shareBtn.click();

      const modal = await firstVisible(tracked.page, [
        tracked.page.getByRole('dialog'),
        tracked.page.locator('[aria-modal="true"]'),
      ]);
      assert.ok(modal, 'Expected Share Plan modal dialog');

      const modalText = await modal.innerText();
      assert.match(modalText, /markdown|copy|json|print|share|link|url/i);
      tracked.assertCleanTelemetry('T1-F9-05');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  test('T1-F9-06: Browser ?plan=<base64url> hydrates encoded location & household context cleanly', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const payload = {
      location: cloneFixture(LOC_SALT_LAKE_BASIN),
      household: cloneFixture(HH_SLC_ELDERLY),
      selectedActionIds: [],
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    try {
      await tracked.page.goto(`${getBaseUrl()}/?plan=${encoded}`, { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      await tracked.page.waitForFunction(
        () => /Salt Lake City/i.test(document.body.innerText || ''),
        { timeout: 10000 },
      );
      tracked.assertCleanTelemetry('T1-F9-06');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  // =========================================================================
  // F10: UI Shell, Routes, Responsive Layout & Accessibility (6 tests)
  // =========================================================================

  test('T1-F10-01: Desktop 1440x900 loads / with zero errors and no horizontal overflow', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();
      await tracked.assertNoHorizontalOverflow('Desktop 1440x900');
      tracked.assertCleanTelemetry('T1-F10-01');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  test('T1-F10-02: Mobile 390x844 loads / with zero errors and no horizontal overflow', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 390, height: 844 } });
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();
      await tracked.assertNoHorizontalOverflow('Mobile 390x844');
      tracked.assertCleanTelemetry('T1-F10-02');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  test('T1-F10-03: Semantic landmarks (<header>, <main>), skip link, and labeled form controls exist', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      const a11y = await inspectAccessibilityStructure(tracked.page);
      assert.ok(a11y.hasHeader, 'Expected <header> or [role="banner"]');
      assert.ok(a11y.hasMain, 'Expected <main> or [role="main"]');
      assert.ok(a11y.skipLinks.length >= 1, 'Expected skip-to-content link a[href^="#"]');
      assert.ok(a11y.controlCount >= 1, 'Expected form controls on /');
      assert.deepEqual(
        a11y.unlabeledControls,
        [],
        `Found unlabeled form controls: ${JSON.stringify(a11y.unlabeledControls)}`,
      );
      tracked.assertCleanTelemetry('T1-F10-03');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  test('T1-F10-04: Switching contrasting demo personas updates displayed context and reaches all 3 categories', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      const personaButtons = tracked.page.locator('button').filter({
        hasText: /Delhi|Salt Lake|London|Beijing|Lahore|Persona|Family|Apartment|Commuter/i,
      });
      const count = await personaButtons.count();
      assert.ok(count >= 2, `Expected >= 2 persona/preset buttons, found ${count}`);

      await personaButtons.nth(0).click();
      await tracked.page.waitForTimeout(400);
      const firstText = await tracked.page.locator('main').innerText();

      await personaButtons.nth(1).click();
      await tracked.page.waitForTimeout(400);
      const secondText = await tracked.page.locator('main').innerText();

      assert.notEqual(firstText, secondText, 'Expected contrasting personas to update displayed guidance');

      // Ensure all 3 categories are reachable (via tabs or visible sections)
      const tabs = tracked.page.locator('[role="tab"]');
      const tabCount = await tabs.count();
      if (tabCount >= 3) {
        const combinedTabTexts = [];
        for (let i = 0; i < tabCount; i++) {
          await tabs.nth(i).click();
          combinedTabTexts.push(await tabs.nth(i).innerText());
        }
        const joined = combinedTabTexts.join(' ');
        assert.match(joined, /routine/i);
        assert.match(joined, /indoor|iaq/i);
        assert.match(joined, /alternative|sustainable/i);
      } else {
        assert.match(secondText, /routine/i);
        assert.match(secondText, /indoor/i);
        assert.match(secondText, /alternative/i);
      }

      tracked.assertCleanTelemetry('T1-F10-04');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  test('T1-F10-05: 24h Inversion SVG chart has valid bounding box and Impact Banner shows numeric deltas', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      const svgBox = await tracked.page.evaluate(() => {
        const svgs = Array.from(document.querySelectorAll('main svg'));
        return svgs
          .map((s) => {
            const r = s.getBoundingClientRect();
            return { width: r.width, height: r.height };
          })
          .find((b) => b.width > 100 && b.height > 60) || null;
      });
      assert.ok(svgBox, 'Expected 24h Inversion <svg> chart with width > 100 and height > 60');

      const mainText = await tracked.page.locator('main').innerText();
      assert.match(mainText, /\d+(?:\.\d+)?\s*(?:µg|ug|%|g\/day|kg)/i);
      tracked.assertCleanTelemetry('T1-F10-05');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  test('T1-F10-06: Keyboard Tab navigation advances focus across interactive controls without trap', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      const visited = [];
      for (let i = 0; i < 6; i++) {
        await tracked.page.keyboard.press('Tab');
        const active = await tracked.page.evaluate(() => {
          const el = document.activeElement;
          return el ? `${el.tagName}:${(el.textContent || el.getAttribute('aria-label') || el.id || '').slice(0, 30)}` : 'NONE';
        });
        visited.push(active);
      }

      const uniqueVisited = new Set(visited.filter((v) => !v.startsWith('BODY')));
      assert.ok(uniqueVisited.size >= 3, `Expected Tab to move across >= 3 distinct controls, saw: ${JSON.stringify(visited)}`);
      tracked.assertCleanTelemetry('T1-F10-06');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });
});
