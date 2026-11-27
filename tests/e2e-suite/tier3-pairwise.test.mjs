import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOC_DELHI_TRAFFIC,
  LOC_SLC_SOLID_FUEL,
  LOC_LONDON_MODERATE,
  LOC_BEIJING_HAZE,
  LOC_LAHORE_BIOMASS,
  HH_DELHI_ASTHMA,
  HH_SLC_ELDERLY,
  HH_LONDON_SEALED,
  HH_BEIJING_WFH_HEPA,
  HH_LAHORE_BIOMASS_ZERO,
  RECOMMENDATION_CATEGORIES,
  cloneFixture,
  getRunId,
  uniqueName,
  assertGuidanceContract,
  assertCleanNarrative,
  groupByCategory,
} from './helpers/fixtures.mjs';
import {
  requestJson,
  assertErrorContract,
} from './helpers/httpClient.mjs';

function extractNumericMetrics(obj) {
  const nums = [];
  if (!obj || typeof obj !== 'object') return nums;
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'householdsParticipating' || k === 'pm25' || k === 'aqi' || k === 'tempC' || k === 'humidityPct') continue;
    if (typeof v === 'number' && Number.isFinite(v)) {
      nums.push(v);
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      nums.push(...extractNumericMetrics(v));
    }
  }
  return nums;
}

describe('Tier 3: Pairwise Combinatorial Matrix (15 Opaque-Box Tests)', () => {
  // =========================================================================
  // Group A: Location x Lifestyle Pairs (T3-01 to T3-04)
  // =========================================================================

  test('T3-01: Contrasting Mega-City Traffic (Delhi) vs Persistent Basin Solid-Fuel (SLC)', async () => {
    const [res1, res2] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_DELHI_TRAFFIC), household: cloneFixture(HH_DELHI_ASTHMA) },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_SLC_SOLID_FUEL), household: cloneFixture(HH_SLC_ELDERLY) },
      }),
    ]);

    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assertGuidanceContract(res1.body);
    assertGuidanceContract(res2.body);

    const p1 = res1.body;
    const p2 = res2.body;

    assert.notEqual(p1.situationBrief.headline, p2.situationBrief.headline);
    assert.notEqual(p1.situationBrief.diagnosis, p2.situationBrief.diagnosis);
    assert.notDeepEqual(
      p1.hourlyCurve.map((h) => h.outdoorPm25),
      p2.hourlyCurve.map((h) => h.outdoorPm25),
    );
    assert.notEqual(p1.baseline.inhaledPm25UgDay, p2.baseline.inhaledPm25UgDay);
    assert.notEqual(p1.baseline.indoorPm25UgM3, p2.baseline.indoorPm25UgM3);
    assert.notEqual(p1.baseline.householdPm25GramsDay, p2.baseline.householdPm25GramsDay);

    const g1 = groupByCategory(p1.recommendations);
    const g2 = groupByCategory(p2.recommendations);
    for (const cat of RECOMMENDATION_CATEGORIES) {
      const top1 = g1.get(cat)[0];
      const top2 = g2.get(cat)[0];
      assert.ok(
        top1.id !== top2.id || top1.title !== top2.title,
        `Expected top ${cat} recommendation to diverge between Delhi and SLC`,
      );
      assert.notEqual(top1.directImpact.causalExplanation, top2.directImpact.causalExplanation);
    }
  });

  test('T3-02: Mild Stagnant Metro Apartment (London) vs Severe Regional Haze WFH + HEPA (Beijing)', async () => {
    const [res1, res2] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_LONDON_MODERATE), household: cloneFixture(HH_LONDON_SEALED) },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_BEIJING_HAZE), household: cloneFixture(HH_BEIJING_WFH_HEPA) },
      }),
    ]);

    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assertGuidanceContract(res1.body);
    assertGuidanceContract(res2.body);

    const p1 = res1.body;
    const p2 = res2.body;

    assert.notEqual(p1.situationBrief.headline, p2.situationBrief.headline);
    assert.notEqual(p1.situationBrief.diagnosis, p2.situationBrief.diagnosis);

    const mean = (curve) => curve.reduce((sum, pt) => sum + pt.outdoorPm25, 0) / curve.length;
    assert.ok(mean(p2.hourlyCurve) > mean(p1.hourlyCurve), 'Expected Beijing mean hourly PM2.5 > London');
    assert.notEqual(p1.baseline.inhaledPm25UgDay, p2.baseline.inhaledPm25UgDay);
    assert.notEqual(p1.baseline.indoorPm25UgM3, p2.baseline.indoorPm25UgM3);
    assert.notEqual(p1.baseline.householdPm25GramsDay, p2.baseline.householdPm25GramsDay);

    const g1 = groupByCategory(p1.recommendations);
    const g2 = groupByCategory(p2.recommendations);
    for (const cat of RECOMMENDATION_CATEGORIES) {
      const top1 = g1.get(cat)[0];
      const top2 = g2.get(cat)[0];
      assert.notEqual(top1.directImpact.causalExplanation, top2.directImpact.causalExplanation);
    }
  });

  test('T3-03: Fixed Severe Location (Delhi) x Contrasting Lifestyles (Roadside 2-Wheeler vs WFH+HEPA)', async () => {
    const loc = cloneFixture(LOC_DELHI_TRAFFIC);
    const [res1, res2] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: loc, household: cloneFixture(HH_DELHI_ASTHMA) },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: loc, household: cloneFixture(HH_BEIJING_WFH_HEPA) },
      }),
    ]);

    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assertGuidanceContract(res1.body);
    assertGuidanceContract(res2.body);

    const p1 = res1.body;
    const p2 = res2.body;

    assert.ok(p1.baseline.inhaledPm25UgDay > p2.baseline.inhaledPm25UgDay);
    assert.ok(p1.baseline.indoorPm25UgM3 > p2.baseline.indoorPm25UgM3);
    assert.notEqual(p1.baseline.householdPm25GramsDay, p2.baseline.householdPm25GramsDay);
    assert.notEqual(p1.baseline.householdCo2eKgDay, p2.baseline.householdCo2eKgDay);

    const topSig1 = RECOMMENDATION_CATEGORIES.map((c) => groupByCategory(p1.recommendations).get(c)[0].title).join('|');
    const topSig2 = RECOMMENDATION_CATEGORIES.map((c) => groupByCategory(p2.recommendations).get(c)[0].title).join('|');
    assert.notEqual(topSig1, topSig2);
  });

  test('T3-04: Fixed Household (SLC Elderly) x Contrasting Location & Inversion Pattern (SLC vs London)', async () => {
    const hh = cloneFixture(HH_SLC_ELDERLY);
    const [res1, res2] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_SLC_SOLID_FUEL), household: hh },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: cloneFixture(LOC_LONDON_MODERATE), household: hh },
      }),
    ]);

    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assertGuidanceContract(res1.body);
    assertGuidanceContract(res2.body);

    const p1 = res1.body;
    const p2 = res2.body;

    assert.notEqual(p1.situationBrief.headline, p2.situationBrief.headline);
    assert.notEqual(p1.situationBrief.diagnosis, p2.situationBrief.diagnosis);
    assert.notDeepEqual(p1.hourlyCurve, p2.hourlyCurve);
    assert.ok(p1.baseline.inhaledPm25UgDay > p2.baseline.inhaledPm25UgDay);
    assert.ok(p1.baseline.indoorPm25UgM3 > p2.baseline.indoorPm25UgM3);
  });

  // =========================================================================
  // Group B: What-If Action Selection x Impact Delta x Budget Tier (T3-05 to T3-08)
  // =========================================================================

  test('T3-05: Action Selection Progression (None -> Single -> Multi-Category)', async () => {
    const baseReq = {
      location: cloneFixture(LOC_DELHI_TRAFFIC),
      household: cloneFixture(HH_DELHI_ASTHMA),
    };

    const step1 = await requestJson('/api/guidance', {
      method: 'POST',
      body: { ...baseReq, selectedActionIds: [] },
    });
    assert.equal(step1.status, 200);
    assertGuidanceContract(step1.body);
    assert.ok(step1.body.afterSelection.inhaledReductionPct <= 0.01);
    assert.ok(Math.abs(step1.body.afterSelection.inhaledPm25UgDay - step1.body.baseline.inhaledPm25UgDay) <= 0.1);

    const byCat = groupByCategory(step1.body.recommendations);
    const topRoutine = byCat.get('low_emission_routine')[0];
    const topIaq = byCat.get('indoor_air_hack')[0];
    const topAlt = byCat.get('sustainable_alternative')[0];

    const step2 = await requestJson('/api/guidance', {
      method: 'POST',
      body: { ...baseReq, selectedActionIds: [topRoutine.id] },
    });
    assert.equal(step2.status, 200);
    assert.ok(step2.body.afterSelection.inhaledPm25UgDay < step2.body.baseline.inhaledPm25UgDay);
    assert.ok(step2.body.afterSelection.inhaledReductionPct > 0);

    const step3 = await requestJson('/api/guidance', {
      method: 'POST',
      body: { ...baseReq, selectedActionIds: [topRoutine.id, topIaq.id, topAlt.id] },
    });
    assert.equal(step3.status, 200);
    assert.ok(step3.body.afterSelection.inhaledPm25UgDay <= step2.body.afterSelection.inhaledPm25UgDay);
    assert.ok(step3.body.afterSelection.inhaledReductionPct >= step2.body.afterSelection.inhaledReductionPct);
    assert.ok(
      step3.body.afterSelection.avoidedPm25GramsDay > 0 ||
        step3.body.afterSelection.avoidedCo2eKgDay > 0,
    );
  });

  test('T3-06: Budget Tier Pair (zero_cost vs moderate_upgrade) on Same Household', async () => {
    const loc = cloneFixture(LOC_SLC_SOLID_FUEL);
    const baseHh = cloneFixture(HH_SLC_ELDERLY);

    const [resZero, resMod] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: loc, household: { ...baseHh, budgetTier: 'zero_cost' } },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: loc, household: { ...baseHh, budgetTier: 'moderate_upgrade' } },
      }),
    ]);

    assert.equal(resZero.status, 200);
    assert.equal(resMod.status, 200);
    assertGuidanceContract(resZero.body);
    assertGuidanceContract(resMod.body);

    const zeroPaidCount = resZero.body.recommendations.filter((r) => r.costTier === 'moderate_upgrade').length;
    assert.equal(zeroPaidCount, 0, 'zero_cost budget tier must not return moderate_upgrade recommendations');

    assert.ok(
      resMod.body.recommendations.some((r) => r.costTier === 'moderate_upgrade' || r.costTier === 'low_cost_diy'),
      'moderate_upgrade budget tier should include upgrade/DIY actions',
    );

    const idsZero = resZero.body.recommendations.map((r) => r.id).join(',');
    const idsMod = resMod.body.recommendations.map((r) => r.id).join(',');
    assert.notEqual(idsZero, idsMod);
  });

  test('T3-07: Budget Tier (low_cost_diy) x Filtration Baseline (none vs central_merv13)', async () => {
    const loc = cloneFixture(LOC_BEIJING_HAZE);
    const baseHh = { ...cloneFixture(HH_BEIJING_WFH_HEPA), budgetTier: 'low_cost_diy' };

    const [resNone, resMerv] = await Promise.all([
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: loc, household: { ...baseHh, filtration: 'none' } },
      }),
      requestJson('/api/guidance', {
        method: 'POST',
        body: { location: loc, household: { ...baseHh, filtration: 'central_merv13' } },
      }),
    ]);

    assert.equal(resNone.status, 200);
    assert.equal(resMerv.status, 200);
    assertGuidanceContract(resNone.body);
    assertGuidanceContract(resMerv.body);

    assert.ok(resNone.body.baseline.indoorPm25UgM3 > resMerv.body.baseline.indoorPm25UgM3);
    assert.ok(resNone.body.baseline.inhaledPm25UgDay > resMerv.body.baseline.inhaledPm25UgDay);

    for (const r of [...resNone.body.recommendations, ...resMerv.body.recommendations]) {
      assert.notEqual(r.costTier, 'moderate_upgrade', 'low_cost_diy budget must not recommend moderate_upgrade');
    }

    const topIaq = groupByCategory(resNone.body.recommendations).get('indoor_air_hack')[0];
    const afterIaq = await requestJson('/api/guidance', {
      method: 'POST',
      body: {
        location: loc,
        household: { ...baseHh, filtration: 'none' },
        selectedActionIds: [topIaq.id],
      },
    });
    assert.equal(afterIaq.status, 200);
    assert.ok(afterIaq.body.afterSelection.indoorPm25UgM3 < afterIaq.body.baseline.indoorPm25UgM3);
  });

  test('T3-08: Dirty Heating/Cooking Fuel (biomass+coal) vs Electric & What-If Emissions Avoidance', async () => {
    const loc = cloneFixture(LOC_LAHORE_BIOMASS);
    const dirtyHh = { ...cloneFixture(HH_LAHORE_BIOMASS_ZERO), budgetTier: 'moderate_upgrade' };
    const cleanHh = {
      ...dirtyHh,
      cookingFuel: 'induction_electric',
      heatingFuel: 'electric_heat_pump',
      kitchenExhaust: 'ducted_hood',
    };

    const [dirtyRes, cleanRes] = await Promise.all([
      requestJson('/api/guidance', { method: 'POST', body: { location: loc, household: dirtyHh, selectedActionIds: [] } }),
      requestJson('/api/guidance', { method: 'POST', body: { location: loc, household: cleanHh, selectedActionIds: [] } }),
    ]);

    assert.equal(dirtyRes.status, 200);
    assert.equal(cleanRes.status, 200);
    assert.ok(dirtyRes.body.baseline.householdPm25GramsDay > cleanRes.body.baseline.householdPm25GramsDay);
    assert.ok(dirtyRes.body.baseline.indoorPm25UgM3 > cleanRes.body.baseline.indoorPm25UgM3);

    const allIds = dirtyRes.body.recommendations.map((r) => r.id);
    const afterRes = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: loc, household: dirtyHh, selectedActionIds: allIds },
    });
    assert.equal(afterRes.status, 200);
    assert.ok(afterRes.body.afterSelection.avoidedPm25GramsDay > 0);
    assert.ok(afterRes.body.afterSelection.avoidedCo2eKgDay > 0);
    assert.ok(afterRes.body.afterSelection.inhaledReductionPct > 0);
  });

  // =========================================================================
  // Group C: Household Sensitivity x Assistant Q&A (T3-09 to T3-12)
  // =========================================================================

  test('T3-09: Location + Sensitivity x Outdoor Exercise/Commute Q&A', async () => {
    const question = 'When is it safest to commute or exercise outdoors today?';
    const [resA, resB] = await Promise.all([
      requestJson('/api/assistant', {
        method: 'POST',
        body: {
          question,
          location: cloneFixture(LOC_DELHI_TRAFFIC),
          household: cloneFixture(HH_DELHI_ASTHMA),
          activeActionIds: [],
        },
      }),
      requestJson('/api/assistant', {
        method: 'POST',
        body: {
          question,
          location: cloneFixture(LOC_SLC_SOLID_FUEL),
          household: cloneFixture(HH_SLC_ELDERLY),
          activeActionIds: [],
        },
      }),
    ]);

    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    assertCleanNarrative(resA.body.answer, 'resA.answer');
    assertCleanNarrative(resB.body.answer, 'resB.answer');
    assert.ok(resA.body.answer.length > 30 && resB.body.answer.length > 30);
    assert.ok(Array.isArray(resA.body.followUpSuggestions) && resA.body.followUpSuggestions.length >= 1);
    assert.ok(Array.isArray(resB.body.followUpSuggestions) && resB.body.followUpSuggestions.length >= 1);
    assert.notEqual(resA.body.answer, resB.body.answer);
    assert.match(resA.body.answer, /delhi|okhla|commut|asthma|morning|nocturnal|pm2\.?5|afternoon|window/i);
    assert.match(resB.body.answer, /salt lake|basin|wood|elderly|cardiovascular|inversion|pm2\.?5|window/i);
  });

  test('T3-10: Cooking Fuel + Exhaust x Indoor Air Q&A', async () => {
    const question = 'How does my cooking and kitchen exhaust affect indoor PM2.5 right now?';
    const [resA, resB] = await Promise.all([
      requestJson('/api/assistant', {
        method: 'POST',
        body: {
          question,
          location: cloneFixture(LOC_LAHORE_BIOMASS),
          household: cloneFixture(HH_LAHORE_BIOMASS_ZERO),
          activeActionIds: [],
        },
      }),
      requestJson('/api/assistant', {
        method: 'POST',
        body: {
          question,
          location: cloneFixture(LOC_BEIJING_HAZE),
          household: cloneFixture(HH_BEIJING_WFH_HEPA),
          activeActionIds: [],
        },
      }),
    ]);

    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    assertCleanNarrative(resA.body.answer, 'resA.answer');
    assertCleanNarrative(resB.body.answer, 'resB.answer');
    assert.ok(resA.body.followUpSuggestions.length >= 1);
    assert.ok(resB.body.followUpSuggestions.length >= 1);
    assert.notEqual(resA.body.answer, resB.body.answer);
    assert.match(resA.body.answer, /biomass|smoke|exhaust|ventilat|cook|indoor|pm2\.?5/i);
    assert.match(resB.body.answer, /induction|ducted|hood|hepa|filtration|indoor|cook|pm2\.?5/i);
  });

  test('T3-11: Active Selected Actions (activeActionIds) x Direct Impact Q&A', async () => {
    const loc = cloneFixture(LOC_DELHI_TRAFFIC);
    const hh = cloneFixture(HH_DELHI_ASTHMA);
    const guidance = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: loc, household: hh, selectedActionIds: [] },
    });
    const byCat = groupByCategory(guidance.body.recommendations);
    const chosen = [byCat.get('low_emission_routine')[0].id, byCat.get('indoor_air_hack')[0].id];

    const question = 'What is the direct impact of the actions I selected?';
    const [resA, resB] = await Promise.all([
      requestJson('/api/assistant', {
        method: 'POST',
        body: { question, location: loc, household: hh, activeActionIds: [] },
      }),
      requestJson('/api/assistant', {
        method: 'POST',
        body: { question, location: loc, household: hh, activeActionIds: chosen },
      }),
    ]);

    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    assertCleanNarrative(resA.body.answer, 'resA.answer');
    assertCleanNarrative(resB.body.answer, 'resB.answer');
    assert.notEqual(resA.body.answer, resB.body.answer);

    if (resB.body.impactHighlight) {
      assertCleanNarrative(resB.body.impactHighlight.metric, 'impactHighlight.metric');
      assertCleanNarrative(resB.body.impactHighlight.delta, 'impactHighlight.delta');
      assertCleanNarrative(resB.body.impactHighlight.explanation, 'impactHighlight.explanation');
    } else {
      assert.match(resB.body.answer, /\d+|%|µg|ug|selected|action|reduc/i);
    }
  });

  test('T3-12: Pregnancy Sensitivity + Sealed Housing + Multi-Turn History Q&A', async () => {
    const res = await requestJson('/api/assistant', {
      method: 'POST',
      body: {
        question: 'Should I open windows in the afternoon or use indoor filtration?',
        location: cloneFixture(LOC_LONDON_MODERATE),
        household: { ...cloneFixture(HH_LONDON_SEALED), sensitivity: 'pregnant' },
        activeActionIds: [],
        history: [
          { role: 'user', content: 'How bad is PM2.5 near Tower Hamlets today?' },
          { role: 'assistant', content: 'Moderate-to-high stagnant urban traffic pollution at 44 ug/m3.' },
        ],
      },
    });

    assert.equal(res.status, 200);
    assertCleanNarrative(res.body.answer, 'pregnant.answer');
    assert.ok(Array.isArray(res.body.followUpSuggestions) && res.body.followUpSuggestions.length >= 1);
    assert.ok(['local-reasoning', 'live-llm'].includes(res.body.providerMeta.engine));
    if (res.body.impactHighlight) {
      assertCleanNarrative(res.body.impactHighlight.metric, 'impactHighlight.metric');
      assertCleanNarrative(res.body.impactHighlight.delta, 'impactHighlight.delta');
      assertCleanNarrative(res.body.impactHighlight.explanation, 'impactHighlight.explanation');
    }
  });

  // =========================================================================
  // Group D: Community Hub x N-Household Scaling x Shareable Plan (T3-13 to T3-15)
  // =========================================================================

  test('T3-13: Create Community Hub x Persistent Retrieval via GET /api/community/hubs', async () => {
    const hubName = uniqueName('t3', 'Sugar-House-Circle');
    const createRes = await requestJson('/api/community/hubs', {
      method: 'POST',
      body: {
        name: hubName,
        city: 'Salt Lake City',
        neighborhood: 'Sugar House Basin',
        householdsParticipating: 75,
        focusTags: ['wood-smoke', 'basin-inversion'],
        location: cloneFixture(LOC_SLC_SOLID_FUEL),
        selectedPlaybookIds: ['no-burn-alert', 'hepa-lending'],
      },
    });
    assert.equal(createRes.status, 201);
    const created = createRes.body.hub;
    assert.ok(typeof created.id === 'string' && created.id.length > 0);
    assert.equal(created.householdsParticipating, 75);

    const listRes = await requestJson('/api/community/hubs');
    assert.equal(listRes.status, 200);
    const found = listRes.body.hubs.find((h) => h.id === created.id);
    assert.ok(found, 'Created hub must persist in GET /api/community/hubs');
    assert.equal(found.name, hubName);
    assert.equal(found.city, 'Salt Lake City');
    assert.equal(found.neighborhood, 'Sugar House Basin');
    assert.equal(found.householdsParticipating, 75);
  });

  let largeHubForPlan = null;

  test('T3-14: N-Household Scaling across 25 vs 250 Households in Same Location', async () => {
    const loc = cloneFixture(LOC_DELHI_TRAFFIC);
    const [smallRes, largeRes] = await Promise.all([
      requestJson('/api/community/hubs', {
        method: 'POST',
        body: {
          name: uniqueName('t3', 'Delhi-Small-25'),
          city: loc.city,
          neighborhood: loc.neighborhood,
          householdsParticipating: 25,
          focusTags: ['no-idling'],
          location: loc,
          selectedPlaybookIds: ['school-zone-no-idling'],
        },
      }),
      requestJson('/api/community/hubs', {
        method: 'POST',
        body: {
          name: uniqueName('t3', 'Delhi-Large-250'),
          city: loc.city,
          neighborhood: loc.neighborhood,
          householdsParticipating: 250,
          focusTags: ['no-idling'],
          location: loc,
          selectedPlaybookIds: ['school-zone-no-idling'],
        },
      }),
    ]);

    assert.equal(smallRes.status, 201);
    assert.equal(largeRes.status, 201);
    largeHubForPlan = largeRes.body.hub;

    const listRes = await requestJson('/api/community/hubs');
    assert.equal(listRes.status, 200);
    const smallHub = listRes.body.hubs.find((h) => h.id === smallRes.body.hub.id);
    const largeHub = listRes.body.hubs.find((h) => h.id === largeRes.body.hub.id);
    assert.ok(smallHub && largeHub);

    const smallMetrics = extractNumericMetrics(smallHub);
    const largeMetrics = extractNumericMetrics(largeHub);
    if (smallMetrics.length > 0 && largeMetrics.length > 0) {
      const sumSmall = smallMetrics.reduce((a, b) => a + b, 0);
      const sumLarge = largeMetrics.reduce((a, b) => a + b, 0);
      assert.ok(
        sumLarge > sumSmall,
        `Expected collective hub metrics for 250 households (${sumLarge}) > 25 households (${sumSmall})`,
      );
    }
  });

  test('T3-15: Shareable Plan Linked via hubId x Retrieval & 404 Clean Error Handling', async () => {
    if (!largeHubForPlan) {
      const hubRes = await requestJson('/api/community/hubs', {
        method: 'POST',
        body: {
          name: uniqueName('t3', 'Delhi-Plan-Hub'),
          city: LOC_DELHI_TRAFFIC.city,
          neighborhood: LOC_DELHI_TRAFFIC.neighborhood,
          householdsParticipating: 100,
          focusTags: ['clean-air'],
          location: cloneFixture(LOC_DELHI_TRAFFIC),
          selectedPlaybookIds: [],
        },
      });
      largeHubForPlan = hubRes.body.hub;
    }

    const guidance = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: cloneFixture(LOC_DELHI_TRAFFIC), household: cloneFixture(HH_DELHI_ASTHMA) },
    });
    const byCat = groupByCategory(guidance.body.recommendations);
    const selectedActionIds = [
      byCat.get('low_emission_routine')[0].id,
      byCat.get('indoor_air_hack')[0].id,
    ];

    const title = uniqueName('t3', 'Delhi-Hub-Plan');
    const createRes = await requestJson('/api/plans', {
      method: 'POST',
      body: {
        title,
        location: cloneFixture(LOC_DELHI_TRAFFIC),
        household: cloneFixture(HH_DELHI_ASTHMA),
        selectedActionIds,
        hubId: largeHubForPlan.id,
      },
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.body.sharePath.includes(createRes.body.id));
    assert.equal(createRes.body.plan.hubId, largeHubForPlan.id);

    const getRes = await requestJson(`/api/plans/${createRes.body.id}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.plan.title, title);
    assert.equal(getRes.body.plan.location.city, LOC_DELHI_TRAFFIC.city);
    assert.equal(getRes.body.plan.household.sensitivity, HH_DELHI_ASTHMA.sensitivity);
    assert.deepEqual(getRes.body.plan.selectedActionIds, selectedActionIds);
    assert.equal(getRes.body.plan.hubId, largeHubForPlan.id);

    const missingRes = await requestJson(`/api/plans/nonexistent-id-${getRunId()}-999`);
    assertErrorContract(missingRes, 404, 'T3-15 missing plan');
  });
});
