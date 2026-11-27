import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COMMUNITY_PLAYBOOKS,
  SEEDED_COMMUNITY_HUBS,
  computeCommunityImpact,
  decodePlanPayload,
  encodePlanPayload,
  getPlaybookById,
  getPlaybooksForLocation,
} from '../../src/shared/communityEngine.js';
import {
  aqiFromPm25,
  computeHourlyDispersionCurve,
  deriveExposureWindows,
  evaluateGuidance,
} from '../../src/shared/exposureEngine.js';
import {
  DEMO_PERSONAS,
  LOCATION_PRESETS,
  getLocationPresetById,
} from '../../src/shared/presets.js';
import {
  AssistantRequestSchema,
  CommunityHubInputSchema,
  CommunityHubSchema,
  GuidanceRequestSchema,
  HouseholdProfileSchema,
  LocationContextSchema,
  SavedPlanInputSchema,
  ShareablePlanPayloadSchema,
  formatZodFieldErrors,
} from '../../src/shared/schemas.js';
import type {
  HouseholdProfile,
  LocationContext,
  RecommendationCategory,
  ShareablePlanPayload,
} from '../../src/shared/types.js';

const ALL_CATEGORIES: readonly RecommendationCategory[] = [
  'low_emission_routine',
  'indoor_air_hack',
  'sustainable_alternative',
];

const MID_RISK_HOUSEHOLD: HouseholdProfile = {
  householdSize: 3,
  hasChildren: true,
  hasElderly: false,
  sensitivity: 'none',
  commuteMode: 'car_solo',
  commuteKmOneWay: 12,
  scheduleFlexibility: 'flexible_offpeak',
  heatingFuel: 'piped_gas_central',
  cookingFuel: 'piped_gas',
  kitchenExhaust: 'recirculating_fan',
  housingType: 'older_leaky_house',
  filtration: 'none',
  budgetTier: 'low_cost_diy',
};

describe('Suite (a): Package Identity & Scripts', () => {
  it('uses space-free URL-friendly package name and defines required scripts', () => {
    const pkgPath = path.resolve(import.meta.dirname, '../../package.json');
    const raw = fs.readFileSync(pkgPath, 'utf-8');
    const pkg = JSON.parse(raw) as {
      name: string;
      type?: string;
      scripts?: Record<string, string>;
    };

    expect(pkg.name).toBe('winter-smog-companion');
    expect(/^[a-z0-9-]+$/.test(pkg.name)).toBe(true);
    expect(pkg.type).toBe('module');
    expect(pkg.scripts).toBeDefined();
    expect(pkg.scripts?.dev).toBeTruthy();
    expect(pkg.scripts?.build).toBeTruthy();
    expect(pkg.scripts?.start).toBeTruthy();
    expect(pkg.scripts?.typecheck).toBeTruthy();
    expect(pkg.scripts?.test).toBeTruthy();
  });
});

describe('Suite (b): Zod Schema Validation & Error Formatting', () => {
  it('accepts all presets, personas, and valid API payloads', () => {
    for (const preset of LOCATION_PRESETS) {
      const parsed = LocationContextSchema.safeParse(preset);
      expect(parsed.success).toBe(true);
    }

    for (const persona of DEMO_PERSONAS) {
      const parsed = HouseholdProfileSchema.safeParse(persona.profile);
      expect(parsed.success).toBe(true);
    }

    const baseLocation = LOCATION_PRESETS[0];
    const baseHousehold = DEMO_PERSONAS[0].profile;

    expect(
      GuidanceRequestSchema.safeParse({
        location: baseLocation,
        household: baseHousehold,
        selectedActionIds: ['shift-errands-to-mixing-window'],
      }).success,
    ).toBe(true);

    expect(
      AssistantRequestSchema.safeParse({
        question: 'When is it safest for my child to walk outside today?',
        location: baseLocation,
        household: baseHousehold,
        activeActionIds: ['shift-errands-to-mixing-window'],
      }).success,
    ).toBe(true);

    expect(
      CommunityHubInputSchema.safeParse({
        name: 'Rohini Clean Air Block',
        city: 'Delhi NCR',
        neighborhood: 'Rohini Sector 9',
        householdsParticipating: 42,
        focusTags: ['zero-burning', 'school-corridor'],
        location: baseLocation,
        selectedPlaybookIds: ['zero-leaf-waste-burn-watch'],
      }).success,
    ).toBe(true);

    expect(
      SavedPlanInputSchema.safeParse({
        title: 'Winter Smog Routine',
        location: baseLocation,
        household: baseHousehold,
        selectedActionIds: ['shift-errands-to-mixing-window'],
      }).success,
    ).toBe(true);

    expect(
      ShareablePlanPayloadSchema.safeParse({
        v: 1,
        title: 'Shared Winter Plan',
        location: baseLocation,
        household: baseHousehold,
        selectedActionIds: ['shift-errands-to-mixing-window'],
      }).success,
    ).toBe(true);
  });

  it('rejects negative/out-of-range PM2.5, empty city/neighborhood, invalid enums, and returns fieldErrors', () => {
    const baseLocation = LOCATION_PRESETS[0];
    const baseHousehold = DEMO_PERSONAS[0].profile;

    const negPm25 = GuidanceRequestSchema.safeParse({
      location: { ...baseLocation, pm25: -5 },
      household: baseHousehold,
    });
    expect(negPm25.success).toBe(false);
    if (!negPm25.success) {
      const formatted = formatZodFieldErrors(negPm25.error);
      expect(formatted.fieldErrors?.['location.pm25']).toBeTruthy();
    }

    expect(
      LocationContextSchema.safeParse({ ...baseLocation, pm25: 2500 }).success,
    ).toBe(false);

    const blankCity = GuidanceRequestSchema.safeParse({
      location: { ...baseLocation, city: '   ' },
      household: baseHousehold,
    });
    expect(blankCity.success).toBe(false);
    if (!blankCity.success) {
      const formatted = formatZodFieldErrors(blankCity.error);
      expect(formatted.fieldErrors?.['location.city']).toBeTruthy();
    }

    expect(
      LocationContextSchema.safeParse({ ...baseLocation, neighborhood: '  ' })
        .success,
    ).toBe(false);

    expect(
      LocationContextSchema.safeParse({
        ...baseLocation,
        dominantSource: 'volcano',
      }).success,
    ).toBe(false);

    expect(
      LocationContextSchema.safeParse({
        ...baseLocation,
        inversionPattern: 'hurricane',
      }).success,
    ).toBe(false);

    expect(
      HouseholdProfileSchema.safeParse({
        ...baseHousehold,
        commuteMode: 'helicopter',
      }).success,
    ).toBe(false);

    expect(
      HouseholdProfileSchema.safeParse({
        ...baseHousehold,
        budgetTier: 'luxury',
      }).success,
    ).toBe(false);

    expect(
      HouseholdProfileSchema.safeParse({ ...baseHousehold, householdSize: 0 })
        .success,
    ).toBe(false);
    expect(
      HouseholdProfileSchema.safeParse({ ...baseHousehold, householdSize: 2.5 })
        .success,
    ).toBe(false);

    expect(
      AssistantRequestSchema.safeParse({
        question: '   ',
        location: baseLocation,
        household: baseHousehold,
        activeActionIds: [],
      }).success,
    ).toBe(false);

    expect(
      CommunityHubInputSchema.safeParse({
        name: '  ',
        city: '',
        neighborhood: '',
        householdsParticipating: 0,
        focusTags: [],
        location: baseLocation,
        selectedPlaybookIds: [],
      }).success,
    ).toBe(false);
  });
});

describe('Suite (c): 24h Inversion Curve Structural Divergence & AQI Consistency', () => {
  it('keeps all preset AQI values aligned with aqiFromPm25', () => {
    for (const preset of LOCATION_PRESETS) {
      expect(preset.aqi).toBe(aqiFromPm25(preset.pm25));
    }
  });

  it('produces structurally distinct curves for nocturnal_morning, persistent_basin, and mild_stagnant', () => {
    const base: Omit<LocationContext, 'inversionPattern'> = {
      city: 'Test Basin',
      neighborhood: 'Central Monitoring Zone',
      pm25: 120,
      aqi: aqiFromPm25(120),
      dominantSource: 'mixed_industrial',
      tempC: 4,
      humidityPct: 72,
      sourceProvenance: 'custom',
    };

    const nocturnal = computeHourlyDispersionCurve({
      ...base,
      inversionPattern: 'nocturnal_morning',
    });
    const basin = computeHourlyDispersionCurve({
      ...base,
      inversionPattern: 'persistent_basin',
    });
    const mild = computeHourlyDispersionCurve({
      ...base,
      inversionPattern: 'mild_stagnant',
    });

    for (const curve of [nocturnal, basin, mild]) {
      expect(curve).toHaveLength(24);
      const mean = curve.reduce((s, p) => s + p.outdoorPm25, 0) / 24;
      expect(Math.abs(mean - 120) / 120).toBeLessThan(0.02);
      for (let h = 0; h < 24; h++) {
        expect(curve[h].hour).toBe(h);
        expect(Number.isFinite(curve[h].outdoorPm25)).toBe(true);
        expect(curve[h].outdoorPm25).toBeGreaterThanOrEqual(0);
      }
    }

    const stats = (curve: typeof nocturnal) => {
      let minPt = curve[0];
      let maxPt = curve[0];
      for (const pt of curve) {
        if (pt.outdoorPm25 < minPt.outdoorPm25) minPt = pt;
        if (pt.outdoorPm25 > maxPt.outdoorPm25) maxPt = pt;
      }
      return { minPt, maxPt, ratio: maxPt.outdoorPm25 / minPt.outdoorPm25 };
    };

    const nocStats = stats(nocturnal);
    const basinStats = stats(basin);
    const mildStats = stats(mild);

    expect(nocStats.ratio).toBeGreaterThanOrEqual(1.55);
    expect(
      nocStats.maxPt.hour <= 9 || nocStats.maxPt.hour >= 21,
    ).toBe(true);
    expect(nocStats.minPt.hour).toBeGreaterThanOrEqual(12);
    expect(nocStats.minPt.hour).toBeLessThanOrEqual(17);

    const nocWindows = deriveExposureWindows(nocturnal);
    expect(nocWindows.bestOutdoorWindow).not.toBe(nocWindows.peakRiskWindow);
    expect(nocWindows.bestAvgPm25).toBeLessThan(nocWindows.peakAvgPm25);

    expect(basinStats.ratio).toBeLessThan(nocStats.ratio);
    expect(basinStats.minPt.outdoorPm25).toBeGreaterThanOrEqual(0.75 * 120);

    expect(mildStats.maxPt.outdoorPm25).toBeLessThan(nocStats.maxPt.outdoorPm25);
    expect(mildStats.minPt.outdoorPm25).toBeLessThan(basinStats.minPt.outdoorPm25);
  });
});

describe('Suite (d): Contrasting Locations & Contrasting Lifestyles Divergence', () => {
  it('diverges across contrasting locations (Delhi NCR vs Salt Lake Basin vs London)', () => {
    const delhi = getLocationPresetById('delhi-ncr')!;
    const saltLake = getLocationPresetById('salt-lake-basin')!;
    const london = getLocationPresetById('london')!;

    const resDelhi = evaluateGuidance(delhi, MID_RISK_HOUSEHOLD);
    const resSalt = evaluateGuidance(saltLake, MID_RISK_HOUSEHOLD);
    const resLondon = evaluateGuidance(london, MID_RISK_HOUSEHOLD);

    expect(resDelhi.baseline.inhaledPm25UgDay).toBeGreaterThan(
      resSalt.baseline.inhaledPm25UgDay,
    );
    expect(resSalt.baseline.inhaledPm25UgDay).toBeGreaterThan(
      resLondon.baseline.inhaledPm25UgDay,
    );

    expect(resDelhi.baseline.indoorPm25UgM3).toBeGreaterThan(
      resSalt.baseline.indoorPm25UgM3,
    );
    expect(resSalt.baseline.indoorPm25UgM3).toBeGreaterThan(
      resLondon.baseline.indoorPm25UgM3,
    );

    for (const res of [resDelhi, resSalt, resLondon]) {
      for (const cat of ALL_CATEGORIES) {
        const count = res.recommendations.filter((r) => r.category === cat).length;
        expect(count).toBeGreaterThanOrEqual(2);
      }
    }

    expect(resDelhi.recommendations[0].directImpact.inhaledPm25SavedUgDay).not.toBe(
      resLondon.recommendations[0].directImpact.inhaledPm25SavedUgDay,
    );
    expect(resDelhi.recommendations[0].directImpact.causalExplanation).toContain(
      'Delhi NCR',
    );
    expect(resLondon.recommendations[0].directImpact.causalExplanation).toContain(
      'London',
    );
  });

  it('diverges across contrasting household lifestyles at the same location', () => {
    const saltLake = getLocationPresetById('salt-lake-basin')!;

    const highExposureProfile: HouseholdProfile = {
      householdSize: 4,
      hasChildren: true,
      hasElderly: false,
      sensitivity: 'asthma_copd',
      commuteMode: 'car_solo',
      commuteKmOneWay: 22,
      scheduleFlexibility: 'flexible_offpeak',
      heatingFuel: 'wood_fireplace_stove',
      cookingFuel: 'solid_biomass',
      kitchenExhaust: 'none',
      housingType: 'older_leaky_house',
      filtration: 'none',
      budgetTier: 'moderate_upgrade',
    };

    const lowExposureProfile: HouseholdProfile = {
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

    const resA = evaluateGuidance(saltLake, highExposureProfile);
    const resB = evaluateGuidance(saltLake, lowExposureProfile);

    expect(resA.baseline.inhaledPm25UgDay).toBeGreaterThan(
      resB.baseline.inhaledPm25UgDay,
    );
    expect(resA.baseline.indoorPm25UgM3).toBeGreaterThan(
      resB.baseline.indoorPm25UgM3,
    );
    expect(resA.baseline.householdPm25GramsDay).toBeGreaterThan(
      resB.baseline.householdPm25GramsDay,
    );
    expect(resA.baseline.householdCo2eKgDay).toBeGreaterThan(
      resB.baseline.householdCo2eKgDay,
    );

    for (const res of [resA, resB]) {
      for (const cat of ALL_CATEGORIES) {
        expect(
          res.recommendations.filter((r) => r.category === cat).length,
        ).toBeGreaterThanOrEqual(2);
      }
    }

    const idsA = resA.recommendations.map((r) => r.id);
    const idsB = resB.recommendations.map((r) => r.id);
    expect(idsA).not.toEqual(idsB);
    expect(resA.recommendations[0].directImpact.avoidedPm25GramsDay).not.toBe(
      resB.recommendations[0].directImpact.avoidedPm25GramsDay,
    );
  });
});

describe('Suite (e): Strict zero_cost Budget Enforcement Across All 5 Presets', () => {
  it('never recommends paid equipment while populating >= 2 zero_cost actions per category', () => {
    const profilesToTest: HouseholdProfile[] = [
      {
        ...DEMO_PERSONAS[0].profile,
        budgetTier: 'zero_cost',
      },
      {
        ...DEMO_PERSONAS[2].profile,
        budgetTier: 'zero_cost',
      },
    ];

    for (const preset of LOCATION_PRESETS) {
      for (const profile of profilesToTest) {
        const res = evaluateGuidance(preset, profile);

        expect(res.recommendations.length).toBeGreaterThanOrEqual(6);
        for (const item of res.recommendations) {
          expect(item.costTier).toBe('zero_cost');
          expect(item.costTier).not.toBe('low_cost_diy');
          expect(item.costTier).not.toBe('moderate_upgrade');
        }

        for (const cat of ALL_CATEGORIES) {
          const catCount = res.recommendations.filter(
            (r) => r.category === cat,
          ).length;
          expect(catCount).toBeGreaterThanOrEqual(2);
        }
      }
    }
  });
});

describe('Suite (f): Monotonic What-If Recalculation & Physical Bounds', () => {
  it('enforces baseline equality on empty selection, monotonic improvements, and safe bounds', () => {
    const delhi = getLocationPresetById('delhi-ncr')!;
    const profile = DEMO_PERSONAS[0].profile;

    const emptyRes = evaluateGuidance(delhi, profile, []);
    expect(emptyRes.selectedActionIds).toEqual([]);
    expect(emptyRes.afterSelection.inhaledPm25UgDay).toBe(
      emptyRes.baseline.inhaledPm25UgDay,
    );
    expect(emptyRes.afterSelection.indoorPm25UgM3).toBe(
      emptyRes.baseline.indoorPm25UgM3,
    );
    expect(emptyRes.afterSelection.inhaledReductionPct).toBe(0);
    expect(emptyRes.afterSelection.avoidedPm25GramsDay).toBe(0);
    expect(emptyRes.afterSelection.avoidedCo2eKgDay).toBe(0);

    const allIds = emptyRes.recommendations.map((r) => r.id);
    expect(allIds.length).toBeGreaterThanOrEqual(4);

    let prevInhaled = emptyRes.baseline.inhaledPm25UgDay;
    let prevIndoor = emptyRes.baseline.indoorPm25UgM3;
    let prevAvoidedPm = 0;
    let prevAvoidedCo2 = 0;

    for (let i = 1; i <= allIds.length; i++) {
      const subset = allIds.slice(0, i);
      const stepRes = evaluateGuidance(delhi, profile, subset);

      expect(stepRes.afterSelection.inhaledPm25UgDay).toBeLessThanOrEqual(
        prevInhaled,
      );
      expect(stepRes.afterSelection.indoorPm25UgM3).toBeLessThanOrEqual(
        prevIndoor,
      );
      expect(stepRes.afterSelection.avoidedPm25GramsDay).toBeGreaterThanOrEqual(
        prevAvoidedPm,
      );
      expect(stepRes.afterSelection.avoidedCo2eKgDay).toBeGreaterThanOrEqual(
        prevAvoidedCo2,
      );

      expect(stepRes.afterSelection.inhaledReductionPct).toBeGreaterThanOrEqual(0);
      expect(stepRes.afterSelection.inhaledReductionPct).toBeLessThan(95);
      expect(stepRes.afterSelection.indoorPm25UgM3).toBeGreaterThanOrEqual(1);
      expect(stepRes.afterSelection.avoidedPm25GramsDay).toBeLessThanOrEqual(
        stepRes.baseline.householdPm25GramsDay,
      );
      expect(stepRes.afterSelection.avoidedCo2eKgDay).toBeLessThanOrEqual(
        stepRes.baseline.householdCo2eKgDay,
      );

      prevInhaled = stepRes.afterSelection.inhaledPm25UgDay;
      prevIndoor = stepRes.afterSelection.indoorPm25UgM3;
      prevAvoidedPm = stepRes.afterSelection.avoidedPm25GramsDay;
      prevAvoidedCo2 = stepRes.afterSelection.avoidedCo2eKgDay;
    }

    const fullRes = evaluateGuidance(delhi, profile, allIds);
    expect(fullRes.afterSelection.inhaledPm25UgDay).toBeLessThan(
      fullRes.baseline.inhaledPm25UgDay,
    );
    expect(fullRes.afterSelection.inhaledReductionPct).toBeGreaterThan(0);

    // Duplicate + unknown ID handling
    const noisyRes = evaluateGuidance(delhi, profile, [
      allIds[0],
      allIds[0],
      'non-existent-id',
      allIds[1],
    ]);
    const cleanPairRes = evaluateGuidance(delhi, profile, [
      allIds[0],
      allIds[1],
    ]);
    expect(noisyRes.selectedActionIds).toEqual([allIds[0], allIds[1]]);
    expect(noisyRes.afterSelection).toEqual(cleanPairRes.afterSelection);
  });
});

describe('Suite (g): Community Engine & Plan Share Helpers', () => {
  it('scales avoided mass linearly with N while bounding corridor drop and synthesizing narrative', () => {
    const delhi = getLocationPresetById('delhi-ncr')!;
    const playbooks = [
      'zero-leaf-waste-burn-watch',
      'neighborhood-clean-air-shelter',
    ];

    const impact10 = computeCommunityImpact(delhi, 10, playbooks);
    const impact250 = computeCommunityImpact(delhi, 250, playbooks);

    expect(impact250.dailyPm25AvoidedGrams).toBeCloseTo(
      25 * impact10.dailyPm25AvoidedGrams,
      1,
    );
    expect(impact250.monthlyPm25AvoidedKg).toBeCloseTo(
      25 * impact10.monthlyPm25AvoidedKg,
      1,
    );
    expect(impact250.dailyCo2eAvoidedKg).toBeCloseTo(
      25 * impact10.dailyCo2eAvoidedKg,
      1,
    );
    expect(impact250.monthlyCo2eAvoidedTonnes).toBeCloseTo(
      25 * impact10.monthlyCo2eAvoidedTonnes,
      2,
    );

    expect(impact250.estimatedCorridorPm25DropPct).toBeGreaterThan(
      impact10.estimatedCorridorPm25DropPct,
    );
    expect(impact10.estimatedCorridorPm25DropPct).toBeGreaterThan(0);
    expect(impact250.estimatedCorridorPm25DropPct).toBeLessThanOrEqual(42);
    expect(impact250.vulnerableResidentsProtectedEstimate).toBeGreaterThan(
      impact10.vulnerableResidentsProtectedEstimate,
    );

    expect(impact250.collectiveNarrative).toContain('Delhi NCR');
    expect(impact250.collectiveNarrative).toContain('250');
    expect(impact250.collectiveNarrative).not.toContain('NaN');
    expect(impact250.collectiveNarrative).not.toContain('undefined');
  });

  it('handles zero households or empty playbooks cleanly without NaN', () => {
    const delhi = getLocationPresetById('delhi-ncr')!;
    const zeroHouseholds = computeCommunityImpact(delhi, 0, [
      'zero-leaf-waste-burn-watch',
    ]);
    const noPlaybooks = computeCommunityImpact(delhi, 50, []);

    for (const res of [zeroHouseholds, noPlaybooks]) {
      expect(res.dailyPm25AvoidedGrams).toBe(0);
      expect(res.estimatedCorridorPm25DropPct).toBe(0);
      expect(res.collectiveNarrative).toContain('Delhi NCR');
      expect(res.collectiveNarrative).not.toContain('NaN');
    }
  });

  it('adapts playbook rankings to all 4 dominantSource categories', () => {
    const trafficRanked = getPlaybooksForLocation({
      dominantSource: 'traffic_nox',
      inversionPattern: 'mild_stagnant',
      pm25: 55,
    });
    expect(trafficRanked).toHaveLength(COMMUNITY_PLAYBOOKS.length);
    expect(trafficRanked[0].targetSources).toContain('traffic_nox');

    const woodRanked = getPlaybooksForLocation({
      dominantSource: 'solid_fuel_wood_coal',
      inversionPattern: 'persistent_basin',
      pm25: 85,
    });
    expect(woodRanked[0].id).toBe('clean-burn-alert-pledge');

    const biomassRanked = getPlaybooksForLocation({
      dominantSource: 'regional_haze_biomass',
      inversionPattern: 'nocturnal_morning',
      pm25: 250,
    });
    expect(biomassRanked.slice(0, 2).map((p) => p.id)).toContain(
      'zero-leaf-waste-burn-watch',
    );

    const industrialRanked = getPlaybooksForLocation({
      dominantSource: 'mixed_industrial',
      inversionPattern: 'persistent_basin',
      pm25: 140,
    });
    expect(industrialRanked[0].targetSources).toContain('mixed_industrial');
  });

  it('validates all seeded community hubs and computes positive community impact', () => {
    expect(SEEDED_COMMUNITY_HUBS.length).toBe(4);
    for (const hub of SEEDED_COMMUNITY_HUBS) {
      expect(CommunityHubSchema.safeParse(hub).success).toBe(true);
      expect(hub.location.aqi).toBe(aqiFromPm25(hub.location.pm25));
      for (const pbId of hub.selectedPlaybookIds) {
        expect(getPlaybookById(pbId)).toBeDefined();
      }
      const impact = computeCommunityImpact(
        hub.location,
        hub.householdsParticipating,
        hub.selectedPlaybookIds,
      );
      expect(impact.dailyPm25AvoidedGrams).toBeGreaterThan(0);
      expect(impact.estimatedCorridorPm25DropPct).toBeGreaterThan(0);
    }
  });

  it('round-trips ShareablePlanPayload with Unicode and safely rejects corrupted tokens', () => {
    const baseLoc = LOCATION_PRESETS[0];
    const sample: ShareablePlanPayload = {
      v: 1,
      title: 'Kraków & Łódź Winter Clean-Air Routine — Family Plan',
      location: {
        id: baseLoc.id,
        city: 'Kraków',
        neighborhood: 'Stare Miasto — Śródmieście',
        pm25: baseLoc.pm25,
        aqi: baseLoc.aqi,
        dominantSource: baseLoc.dominantSource,
        tempC: baseLoc.tempC,
        humidityPct: baseLoc.humidityPct,
        inversionPattern: baseLoc.inversionPattern,
        sourceProvenance: baseLoc.sourceProvenance,
      },
      household: DEMO_PERSONAS[0].profile,
      selectedActionIds: [
        'shift-errands-to-mixing-window',
        'diy-corsi-rosenthal-box-fan',
      ],
      hubId: 'hub-south-delhi-rwa',
    };

    const token = encodePlanPayload(sample);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);

    const decoded = decodePlanPayload(token);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.data).toEqual(sample);
    }

    const corrupted = decodePlanPayload('not-valid-base64!!!');
    expect(corrupted.ok).toBe(false);

    const empty = decodePlanPayload('   ');
    expect(empty.ok).toBe(false);
  });
});
