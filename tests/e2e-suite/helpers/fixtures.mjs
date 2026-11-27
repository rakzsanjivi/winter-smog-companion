import assert from 'node:assert/strict';
import crypto from 'node:crypto';

let cachedRunId = null;

/**
 * Returns a stable run-scoped ID for tagging created community hubs & saved plans.
 */
export function getRunId() {
  if (process.env.E2E_RUN_ID && process.env.E2E_RUN_ID.trim().length > 0) {
    return process.env.E2E_RUN_ID.trim();
  }
  if (!cachedRunId) {
    cachedRunId = `e2e-${crypto.randomUUID().slice(0, 8)}`;
  }
  return cachedRunId;
}

/**
 * Builds a unique run-scoped name/title for mutating E2E requests.
 */
export function uniqueName(prefix, label) {
  return `${prefix}-${getRunId()}-${label}`;
}

export function cloneFixture(obj) {
  return structuredClone(obj);
}

// ---------------------------------------------------------------------------
// Opaque-box LocationContext Fixtures (strictly from PROJECT.md contracts)
// ---------------------------------------------------------------------------

export const LOC_DELHI_SEVERE = {
  city: 'Delhi NCR',
  neighborhood: 'Anand Vihar',
  pm25: 290,
  aqi: 340,
  dominantSource: 'regional_haze_biomass',
  tempC: 9,
  humidityPct: 78,
  inversionPattern: 'nocturnal_morning',
  sourceProvenance: 'curated',
};

export const LOC_DELHI_TRAFFIC = {
  city: 'Delhi NCR',
  neighborhood: 'Okhla Roadside',
  pm25: 285,
  aqi: 335,
  dominantSource: 'traffic_nox',
  tempC: 9,
  humidityPct: 78,
  inversionPattern: 'nocturnal_morning',
  sourceProvenance: 'curated',
};

export const LOC_SALT_LAKE_BASIN = {
  city: 'Salt Lake City',
  neighborhood: 'Rose Park',
  pm25: 95,
  aqi: 171,
  dominantSource: 'traffic_nox',
  tempC: -4,
  humidityPct: 68,
  inversionPattern: 'persistent_basin',
  sourceProvenance: 'curated',
};

export const LOC_SLC_SOLID_FUEL = {
  city: 'Salt Lake City',
  neighborhood: 'Sugar House Basin',
  pm25: 92,
  aqi: 170,
  dominantSource: 'solid_fuel_wood_coal',
  tempC: -3,
  humidityPct: 68,
  inversionPattern: 'persistent_basin',
  sourceProvenance: 'curated',
};

export const LOC_LONDON_MODERATE = {
  city: 'London',
  neighborhood: 'Tower Hamlets',
  pm25: 42,
  aqi: 117,
  dominantSource: 'traffic_nox',
  tempC: 5,
  humidityPct: 82,
  inversionPattern: 'mild_stagnant',
  sourceProvenance: 'curated',
};

export const LOC_BEIJING_HAZE = {
  city: 'Beijing',
  neighborhood: 'Chaoyang',
  pm25: 165,
  aqi: 215,
  dominantSource: 'regional_haze_biomass',
  tempC: -2,
  humidityPct: 58,
  inversionPattern: 'nocturnal_morning',
  sourceProvenance: 'curated',
};

export const LOC_LAHORE_BIOMASS = {
  city: 'Lahore',
  neighborhood: 'Gulberg',
  pm25: 310,
  aqi: 360,
  dominantSource: 'regional_haze_biomass',
  tempC: 11,
  humidityPct: 82,
  inversionPattern: 'nocturnal_morning',
  sourceProvenance: 'custom',
};

// ---------------------------------------------------------------------------
// Opaque-box HouseholdProfile Fixtures (strictly from PROJECT.md contracts)
// ---------------------------------------------------------------------------

export const HH_HIGH_EXPOSURE_FAMILY = {
  householdSize: 4,
  hasChildren: true,
  hasElderly: true,
  sensitivity: 'asthma_copd',
  commuteMode: 'car_solo',
  commuteKmOneWay: 18,
  scheduleFlexibility: 'fixed_peak',
  heatingFuel: 'wood_fireplace_stove',
  cookingFuel: 'solid_biomass',
  kitchenExhaust: 'none',
  housingType: 'older_leaky_house',
  filtration: 'none',
  budgetTier: 'low_cost_diy',
};

export const HH_LOW_EXPOSURE_REMOTE = {
  householdSize: 2,
  hasChildren: false,
  hasElderly: false,
  sensitivity: 'none',
  commuteMode: 'remote_wfh',
  commuteKmOneWay: 0,
  scheduleFlexibility: 'remote_capable',
  heatingFuel: 'electric_heat_pump',
  cookingFuel: 'induction_electric',
  kitchenExhaust: 'ducted_hood',
  housingType: 'modern_sealed_home',
  filtration: 'central_merv13',
  budgetTier: 'moderate_upgrade',
};

export const HH_DELHI_ASTHMA = {
  householdSize: 4,
  hasChildren: true,
  hasElderly: false,
  sensitivity: 'asthma_copd',
  commuteMode: 'two_wheeler',
  commuteKmOneWay: 14,
  scheduleFlexibility: 'flexible_offpeak',
  heatingFuel: 'unheated_drafty',
  cookingFuel: 'lpg_cylinder',
  kitchenExhaust: 'window_only',
  housingType: 'ground_floor_roadside',
  filtration: 'none',
  budgetTier: 'low_cost_diy',
};

export const HH_SLC_ELDERLY = {
  householdSize: 2,
  hasChildren: false,
  hasElderly: true,
  sensitivity: 'cardiovascular_elderly',
  commuteMode: 'car_solo',
  commuteKmOneWay: 18,
  scheduleFlexibility: 'fixed_peak',
  heatingFuel: 'wood_fireplace_stove',
  cookingFuel: 'piped_gas',
  kitchenExhaust: 'recirculating_fan',
  housingType: 'older_leaky_house',
  filtration: 'diy_box_fan',
  budgetTier: 'moderate_upgrade',
};

export const HH_LONDON_SEALED = {
  householdSize: 2,
  hasChildren: false,
  hasElderly: false,
  sensitivity: 'none',
  commuteMode: 'electric_metro_rail',
  commuteKmOneWay: 10,
  scheduleFlexibility: 'flexible_offpeak',
  heatingFuel: 'piped_gas_central',
  cookingFuel: 'piped_gas',
  kitchenExhaust: 'recirculating_fan',
  housingType: 'modern_sealed_home',
  filtration: 'none',
  budgetTier: 'low_cost_diy',
};

export const HH_BEIJING_WFH_HEPA = {
  householdSize: 3,
  hasChildren: true,
  hasElderly: false,
  sensitivity: 'pregnant',
  commuteMode: 'remote_wfh',
  commuteKmOneWay: 0,
  scheduleFlexibility: 'remote_capable',
  heatingFuel: 'electric_heat_pump',
  cookingFuel: 'induction_electric',
  kitchenExhaust: 'ducted_hood',
  housingType: 'apartment_highrise',
  filtration: 'single_hepa',
  budgetTier: 'moderate_upgrade',
};

export const HH_LAHORE_BIOMASS_ZERO = {
  householdSize: 6,
  hasChildren: true,
  hasElderly: true,
  sensitivity: 'asthma_copd',
  commuteMode: 'diesel_bus',
  commuteKmOneWay: 12,
  scheduleFlexibility: 'fixed_peak',
  heatingFuel: 'coal_kerosene_heater',
  cookingFuel: 'solid_biomass',
  kitchenExhaust: 'none',
  housingType: 'older_leaky_house',
  filtration: 'none',
  budgetTier: 'zero_cost',
};

export const RECOMMENDATION_CATEGORIES = [
  'low_emission_routine',
  'indoor_air_hack',
  'sustainable_alternative',
];

export const COST_TIERS = ['zero_cost', 'low_cost_diy', 'moderate_upgrade'];
export const RISK_LEVELS = ['moderate', 'high', 'severe', 'hazardous'];

/**
 * Verifies a narrative/explanation string is non-empty and free of template leakage.
 */
export function assertCleanNarrative(text, label = 'narrative') {
  assert.equal(typeof text, 'string', `${label} must be a string`);
  assert.ok(text.trim().length > 0, `${label} must not be empty`);
  assert.doesNotMatch(text, /\bundefined\b/, `${label} must not contain 'undefined'`);
  assert.doesNotMatch(text, /\bNaN\b/, `${label} must not contain 'NaN'`);
  assert.ok(!text.includes('[object Object]'), `${label} must not contain '[object Object]'`);
  assert.doesNotMatch(text, /\bTODO\b/, `${label} must not contain 'TODO'`);
  assert.doesNotMatch(text, /lorem\s+ipsum/i, `${label} must not contain 'Lorem ipsum'`);
}

function assertFiniteNumber(value, label, { min = -Infinity, max = Infinity } = {}) {
  assert.equal(typeof value, 'number', `${label} must be a number (got ${typeof value})`);
  assert.ok(Number.isFinite(value), `${label} must be finite (got ${value})`);
  assert.ok(value >= min, `${label} must be >= ${min} (got ${value})`);
  assert.ok(value <= max, `${label} must be <= ${max} (got ${value})`);
}

/**
 * Full opaque-box assertion of the GuidanceResponse contract from PROJECT.md.
 */
export function assertGuidanceContract(body, { minExplanationChars = 20 } = {}) {
  assert.ok(body && typeof body === 'object', 'GuidanceResponse must be an object');

  // 1. situationBrief
  const brief = body.situationBrief;
  assert.ok(brief && typeof brief === 'object', 'situationBrief must be an object');
  assertCleanNarrative(brief.headline, 'situationBrief.headline');
  assertCleanNarrative(brief.diagnosis, 'situationBrief.diagnosis');
  assertCleanNarrative(brief.bestOutdoorWindow, 'situationBrief.bestOutdoorWindow');
  assertCleanNarrative(brief.peakRiskWindow, 'situationBrief.peakRiskWindow');
  assert.ok(Array.isArray(brief.primaryDrivers) && brief.primaryDrivers.length >= 1,
    'situationBrief.primaryDrivers must be a non-empty array');
  for (const [i, driver] of brief.primaryDrivers.entries()) {
    assertCleanNarrative(driver, `situationBrief.primaryDrivers[${i}]`);
  }

  // 2. hourlyCurve (24 hours, 0..23)
  assert.ok(Array.isArray(body.hourlyCurve), 'hourlyCurve must be an array');
  assert.equal(body.hourlyCurve.length, 24, 'hourlyCurve must contain 24 hourly entries');
  const seenHours = new Set();
  for (const [idx, point] of body.hourlyCurve.entries()) {
    assert.ok(point && typeof point === 'object', `hourlyCurve[${idx}] must be an object`);
    assert.ok(Number.isInteger(point.hour) && point.hour >= 0 && point.hour <= 23,
      `hourlyCurve[${idx}].hour must be integer 0..23 (got ${point.hour})`);
    seenHours.add(point.hour);
    assertCleanNarrative(point.label, `hourlyCurve[${idx}].label`);
    assertFiniteNumber(point.outdoorPm25, `hourlyCurve[${idx}].outdoorPm25`, { min: 0 });
    assert.ok(RISK_LEVELS.includes(point.riskLevel),
      `hourlyCurve[${idx}].riskLevel invalid: ${point.riskLevel}`);
  }
  assert.equal(seenHours.size, 24, 'hourlyCurve must cover all 24 unique hours 0..23');

  // 3. baseline metrics
  const base = body.baseline;
  assert.ok(base && typeof base === 'object', 'baseline must be an object');
  assertFiniteNumber(base.inhaledPm25UgDay, 'baseline.inhaledPm25UgDay', { min: 0 });
  assertFiniteNumber(base.indoorPm25UgM3, 'baseline.indoorPm25UgM3', { min: 0 });
  assertFiniteNumber(base.householdPm25GramsDay, 'baseline.householdPm25GramsDay', { min: 0 });
  assertFiniteNumber(base.householdCo2eKgDay, 'baseline.householdCo2eKgDay', { min: 0 });

  // 4. afterSelection metrics
  const after = body.afterSelection;
  assert.ok(after && typeof after === 'object', 'afterSelection must be an object');
  assertFiniteNumber(after.inhaledPm25UgDay, 'afterSelection.inhaledPm25UgDay', { min: 0 });
  assertFiniteNumber(after.indoorPm25UgM3, 'afterSelection.indoorPm25UgM3', { min: 0 });
  assertFiniteNumber(after.inhaledReductionPct, 'afterSelection.inhaledReductionPct', { min: 0, max: 100 });
  assertFiniteNumber(after.avoidedPm25GramsDay, 'afterSelection.avoidedPm25GramsDay', { min: 0 });
  assertFiniteNumber(after.avoidedCo2eKgDay, 'afterSelection.avoidedCo2eKgDay', { min: 0 });

  // 5. recommendations (all 3 categories present)
  assert.ok(Array.isArray(body.recommendations) && body.recommendations.length >= 3,
    'recommendations must be an array with at least 3 items');
  const seenCategories = new Set();
  const seenIds = new Set();
  for (const [idx, rec] of body.recommendations.entries()) {
    assert.ok(rec && typeof rec === 'object', `recommendations[${idx}] must be an object`);
    assert.equal(typeof rec.id, 'string', `recommendations[${idx}].id must be string`);
    assert.ok(rec.id.trim().length > 0, `recommendations[${idx}].id must be non-empty`);
    assert.ok(!seenIds.has(rec.id), `duplicate recommendation id: ${rec.id}`);
    seenIds.add(rec.id);

    assert.ok(RECOMMENDATION_CATEGORIES.includes(rec.category),
      `recommendations[${idx}].category invalid: ${rec.category}`);
    seenCategories.add(rec.category);

    assertCleanNarrative(rec.title, `recommendations[${idx}].title`);
    assertCleanNarrative(rec.summary, `recommendations[${idx}].summary`);
    assertCleanNarrative(rec.timingOrTrigger, `recommendations[${idx}].timingOrTrigger`);
    assertCleanNarrative(rec.feasibilityTag, `recommendations[${idx}].feasibilityTag`);
    assert.ok(COST_TIERS.includes(rec.costTier),
      `recommendations[${idx}].costTier invalid: ${rec.costTier}`);

    assert.ok(Array.isArray(rec.steps) && rec.steps.length >= 1,
      `recommendations[${idx}].steps must have >= 1 step`);
    for (const [sIdx, step] of rec.steps.entries()) {
      assertCleanNarrative(step, `recommendations[${idx}].steps[${sIdx}]`);
    }

    const impact = rec.directImpact;
    assert.ok(impact && typeof impact === 'object', `recommendations[${idx}].directImpact must be an object`);
    assertFiniteNumber(impact.inhaledPm25ReductionPct, `recommendations[${idx}].directImpact.inhaledPm25ReductionPct`, { min: 0, max: 100 });
    assertFiniteNumber(impact.inhaledPm25SavedUgDay, `recommendations[${idx}].directImpact.inhaledPm25SavedUgDay`, { min: 0 });
    assertFiniteNumber(impact.indoorPm25AfterUgM3, `recommendations[${idx}].directImpact.indoorPm25AfterUgM3`, { min: 0 });
    assertFiniteNumber(impact.avoidedPm25GramsDay, `recommendations[${idx}].directImpact.avoidedPm25GramsDay`, { min: 0 });
    assertFiniteNumber(impact.avoidedCo2eKgDay, `recommendations[${idx}].directImpact.avoidedCo2eKgDay`, { min: 0 });
    assertCleanNarrative(impact.causalExplanation, `recommendations[${idx}].directImpact.causalExplanation`);
    assert.ok(impact.causalExplanation.trim().length >= minExplanationChars,
      `recommendations[${idx}].directImpact.causalExplanation must be >= ${minExplanationChars} chars`);
  }

  for (const cat of RECOMMENDATION_CATEGORIES) {
    assert.ok(seenCategories.has(cat), `recommendations missing category '${cat}'`);
  }

  // 6. selectedActionIds & providerMeta
  assert.ok(Array.isArray(body.selectedActionIds), 'selectedActionIds must be an array');
  for (const id of body.selectedActionIds) {
    assert.equal(typeof id, 'string', 'selectedActionIds entries must be strings');
  }

  const meta = body.providerMeta;
  assert.ok(meta && typeof meta === 'object', 'providerMeta must be an object');
  assert.ok(['local-reasoning', 'live-llm'].includes(meta.engine),
    `providerMeta.engine invalid: ${meta.engine}`);
  assert.ok(Number.isFinite(Date.parse(meta.generatedAt)),
    `providerMeta.generatedAt must be valid ISO date (got ${meta.generatedAt})`);
}

export function groupByCategory(recommendations) {
  const map = new Map();
  for (const cat of RECOMMENDATION_CATEGORIES) {
    map.set(cat, []);
  }
  for (const rec of recommendations) {
    if (!map.has(rec.category)) map.set(rec.category, []);
    map.get(rec.category).push(rec);
  }
  return map;
}
