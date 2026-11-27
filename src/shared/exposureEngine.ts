import type {
  BudgetTier,
  CommuteMode,
  DirectImpact,
  DominantSmogSource,
  ExposureAfterSelection,
  ExposureBaseline,
  HouseholdProfile,
  HourlyDispersionPoint,
  LocationContext,
  RecommendationCategory,
  RecommendationItem,
  RiskLevel,
} from './types.js';

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function circularDist24(hour: number, center: number): number {
  const diff = Math.abs(hour - center);
  return Math.min(diff, 24 - diff);
}

function gaussianLobe(hour: number, center: number, sigma: number): number {
  const d = circularDist24(hour, center);
  return Math.exp(-(d * d) / (2 * sigma * sigma));
}

function formatHour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  return `${String(h).padStart(2, '0')}:00`;
}

// --- 1. AQI Piecewise Linear Breakpoints ---

interface AqiBreakpoint {
  cLow: number;
  cHigh: number;
  iLow: number;
  iHigh: number;
}

const PM25_AQI_BREAKPOINTS: readonly AqiBreakpoint[] = [
  { cLow: 0, cHigh: 12.0, iLow: 0, iHigh: 50 },
  { cLow: 12.1, cHigh: 35.4, iLow: 51, iHigh: 100 },
  { cLow: 35.5, cHigh: 55.4, iLow: 101, iHigh: 150 },
  { cLow: 55.5, cHigh: 150.4, iLow: 151, iHigh: 200 },
  { cLow: 150.5, cHigh: 250.4, iLow: 201, iHigh: 300 },
  { cLow: 250.5, cHigh: 350.4, iLow: 301, iHigh: 400 },
  { cLow: 350.5, cHigh: 500.4, iLow: 401, iHigh: 500 },
];

export function aqiFromPm25(pm25: number): number {
  if (!Number.isFinite(pm25) || pm25 <= 0) {
    return 0;
  }
  const truncated = Math.floor(pm25 * 10) / 10;
  for (const bp of PM25_AQI_BREAKPOINTS) {
    if (truncated <= bp.cHigh) {
      const c = Math.max(bp.cLow, truncated);
      const ratio = (c - bp.cLow) / (bp.cHigh - bp.cLow);
      return Math.round(bp.iLow + ratio * (bp.iHigh - bp.iLow));
    }
  }
  const extra = ((truncated - 500.4) / 149.9) * 99;
  return Math.min(999, Math.round(500 + extra));
}

// --- 2. 24-Hour Boundary-Layer Inversion Dispersion Model ---

export function classifyHourlyRisk(outdoorPm25: number): RiskLevel {
  if (outdoorPm25 < 35) return 'moderate';
  if (outdoorPm25 < 90) return 'high';
  if (outdoorPm25 < 200) return 'severe';
  return 'hazardous';
}

export function computeHourlyDispersionCurve(
  location: LocationContext,
): HourlyDispersionPoint[] {
  const meanPm25 = Number.isFinite(location.pm25) ? Math.max(0, location.pm25) : 0;
  if (meanPm25 === 0) {
    return Array.from({ length: 24 }, (_, hour) => ({
      hour,
      label: formatHour(hour),
      outdoorPm25: 0,
      riskLevel: 'moderate' as RiskLevel,
    }));
  }

  const weights: number[] = new Array(24).fill(0);

  for (let h = 0; h < 24; h++) {
    let w = 1.0;

    if (location.inversionPattern === 'nocturnal_morning') {
      w =
        0.82 +
        0.58 * gaussianLobe(h, 8.0, 2.2) +
        0.40 * gaussianLobe(h, 23.5, 3.5) -
        0.44 * gaussianLobe(h, 14.5, 2.5);
    } else if (location.inversionPattern === 'persistent_basin') {
      w =
        0.96 +
        0.14 * gaussianLobe(h, 8.5, 2.5) +
        0.12 * gaussianLobe(h, 20.0, 3.0) -
        0.12 * gaussianLobe(h, 14.5, 2.2);
    } else {
      // mild_stagnant: bimodal rush peaks with cleaner midday and overnight trough
      w =
        0.80 +
        0.34 * gaussianLobe(h, 8.5, 2.0) +
        0.36 * gaussianLobe(h, 18.5, 2.2) -
        0.22 * gaussianLobe(h, 13.5, 2.2) -
        0.08 * gaussianLobe(h, 2.5, 2.0);
    }

    // Dominant source diurnal signature
    if (location.dominantSource === 'traffic_nox') {
      if ((h >= 7 && h <= 9) || (h >= 17 && h <= 19)) {
        w += 0.12;
      } else if (h >= 1 && h <= 4) {
        w -= 0.08;
      }
    } else if (location.dominantSource === 'solid_fuel_wood_coal') {
      if (h >= 18 && h <= 23) {
        w += 0.15;
      }
    } else if (location.dominantSource === 'regional_haze_biomass') {
      if (h >= 22 || h <= 9) {
        w += 0.10;
      }
    } else if (location.dominantSource === 'mixed_industrial') {
      w += 0.08;
    }

    // Cold-air nocturnal boundary stability
    if (location.tempC < 5) {
      const coldStrength = clamp((5 - location.tempC) * 0.008, 0, 0.14);
      if (h >= 21 || h <= 8) {
        w *= 1 + coldStrength;
      } else if (h >= 13 && h <= 16) {
        w *= 1 - coldStrength * 0.25;
      }
    }

    // High winter humidity hygroscopic aerosol swelling during fog hours
    if (location.humidityPct > 70 && (h >= 22 || h <= 9)) {
      const fogBoost = clamp(((location.humidityPct - 70) / 30) * 0.12, 0, 0.12);
      w *= 1 + fogBoost;
    }

    weights[h] = Math.max(0.25, w);
  }

  const meanWeight = weights.reduce((acc, v) => acc + v, 0) / 24;

  return weights.map((w, hour) => {
    const outdoorPm25 = round1(Math.max(1, meanPm25 * (w / meanWeight)));
    return {
      hour,
      label: formatHour(hour),
      outdoorPm25,
      riskLevel: classifyHourlyRisk(outdoorPm25),
    };
  });
}

export const computeHourlyInversionCurve = computeHourlyDispersionCurve;

export interface ExposureWindows {
  bestOutdoorWindow: string;
  peakRiskWindow: string;
  bestStartHour: number;
  peakStartHour: number;
  bestAvgPm25: number;
  peakAvgPm25: number;
}

export function deriveExposureWindows(
  hourlyCurve: HourlyDispersionPoint[],
): ExposureWindows {
  if (hourlyCurve.length === 0) {
    return {
      bestOutdoorWindow: '13:00–16:00 (~0 µg/m³ avg)',
      peakRiskWindow: '07:00–10:00 (~0 µg/m³ avg)',
      bestStartHour: 13,
      peakStartHour: 7,
      bestAvgPm25: 0,
      peakAvgPm25: 0,
    };
  }

  let bestStartHour = 0;
  let bestAvg = Number.POSITIVE_INFINITY;
  let peakStartHour = 0;
  let peakAvg = Number.NEGATIVE_INFINITY;

  for (let start = 0; start < hourlyCurve.length; start++) {
    const h0 = hourlyCurve[start].outdoorPm25;
    const h1 = hourlyCurve[(start + 1) % hourlyCurve.length].outdoorPm25;
    const h2 = hourlyCurve[(start + 2) % hourlyCurve.length].outdoorPm25;
    const avg = (h0 + h1 + h2) / 3;
    if (avg < bestAvg) {
      bestAvg = avg;
      bestStartHour = start;
    }
    if (avg > peakAvg) {
      peakAvg = avg;
      peakStartHour = start;
    }
  }

  const bestRounded = Math.round(bestAvg);
  const peakRounded = Math.round(peakAvg);

  return {
    bestOutdoorWindow: `${formatHour(bestStartHour)}–${formatHour(bestStartHour + 3)} (~${bestRounded} µg/m³ avg)`,
    peakRiskWindow: `${formatHour(peakStartHour)}–${formatHour(peakStartHour + 3)} (~${peakRounded} µg/m³ avg)`,
    bestStartHour,
    peakStartHour,
    bestAvgPm25: round1(bestAvg),
    peakAvgPm25: round1(peakAvg),
  };
}

// --- 3. Indoor/Outdoor Mass Balance, Inhaled Dose & Household Emissions ---

export interface ExposureModifiers {
  infiltrationMultiplier?: number;
  extraFiltrationEff?: number;
  sleepZoneMultiplier?: number;
  cookingEmissionMultiplier?: number;
  heatingEmissionMultiplier?: number;
  commuteEmissionMultiplier?: number;
  errandsEmissionMultiplier?: number;
  commuteExposureMultiplier?: number;
  errandsExposureMultiplier?: number;
  shiftCommuteToOffpeak?: boolean;
  shiftErrandsToBestWindow?: boolean;
}

const HOUSING_INFILTRATION: Record<HouseholdProfile['housingType'], number> = {
  modern_sealed_home: 0.42,
  apartment_highrise: 0.54,
  ground_floor_roadside: 0.66,
  older_leaky_house: 0.78,
};

const FILTRATION_BASE_EFF: Record<HouseholdProfile['filtration'], number> = {
  none: 0,
  diy_box_fan: 0.52,
  single_hepa: 0.58,
  central_merv13: 0.70,
};

const FILTRATION_LEAKY_EFF: Record<HouseholdProfile['filtration'], number> = {
  none: 0,
  diy_box_fan: 0.45,
  single_hepa: 0.50,
  central_merv13: 0.64,
};

const COOKING_INCREMENT_BASE: Record<HouseholdProfile['cookingFuel'], number> = {
  induction_electric: 2.5,
  piped_gas: 14.0,
  lpg_cylinder: 18.0,
  solid_biomass: 85.0,
};

const HEATING_INCREMENT_BASE: Record<HouseholdProfile['heatingFuel'], number> = {
  electric_heat_pump: 0,
  piped_gas_central: 2.0,
  unheated_drafty: 0,
  wood_fireplace_stove: 28.0,
  coal_kerosene_heater: 42.0,
};

const COMMUTE_SPEED_KMH: Record<CommuteMode, number> = {
  car_solo: 26,
  two_wheeler: 24,
  diesel_bus: 20,
  electric_metro_rail: 32,
  walking_cycling: 11,
  remote_wfh: 1,
};

const COMMUTE_CABIN_PENETRATION: Record<CommuteMode, number> = {
  car_solo: 0.75,
  two_wheeler: 1.45,
  diesel_bus: 1.20,
  electric_metro_rail: 0.65,
  walking_cycling: 1.15,
  remote_wfh: 0,
};

const COMMUTE_VENTILATION_M3H: Record<CommuteMode, number> = {
  car_solo: 0.75,
  two_wheeler: 1.05,
  diesel_bus: 0.85,
  electric_metro_rail: 0.85,
  walking_cycling: 1.85,
  remote_wfh: 0,
};

const COMMUTE_PM25_G_PER_KM: Record<CommuteMode, number> = {
  car_solo: 0.14,
  two_wheeler: 0.24,
  diesel_bus: 0.08,
  electric_metro_rail: 0.015,
  walking_cycling: 0,
  remote_wfh: 0,
};

const COMMUTE_CO2E_KG_PER_KM: Record<CommuteMode, number> = {
  car_solo: 0.21,
  two_wheeler: 0.09,
  diesel_bus: 0.085,
  electric_metro_rail: 0.032,
  walking_cycling: 0,
  remote_wfh: 0,
};

const HEATING_EMISSION_BASE: Record<
  HouseholdProfile['heatingFuel'],
  { pm25Grams: number; co2eKg: number }
> = {
  electric_heat_pump: { pm25Grams: 0.25, co2eKg: 2.1 },
  piped_gas_central: { pm25Grams: 1.4, co2eKg: 7.8 },
  wood_fireplace_stove: { pm25Grams: 34.0, co2eKg: 6.4 },
  coal_kerosene_heater: { pm25Grams: 48.0, co2eKg: 11.8 },
  unheated_drafty: { pm25Grams: 0, co2eKg: 0 },
};

const COOKING_EMISSION_BASE: Record<
  HouseholdProfile['cookingFuel'],
  { pm25Grams: number; co2eKg: number }
> = {
  induction_electric: { pm25Grams: 0.15, co2eKg: 0.65 },
  piped_gas: { pm25Grams: 1.25, co2eKg: 1.65 },
  lpg_cylinder: { pm25Grams: 1.65, co2eKg: 2.1 },
  solid_biomass: { pm25Grams: 22.0, co2eKg: 4.5 },
};

function meanForHours(
  curve: HourlyDispersionPoint[],
  hours: readonly number[],
): number {
  if (curve.length === 0 || hours.length === 0) return 0;
  let total = 0;
  for (const h of hours) {
    total += curve[((h % 24) + 24) % 24].outdoorPm25;
  }
  return total / hours.length;
}

export function computeExposureSnapshot(
  location: LocationContext,
  household: HouseholdProfile,
  modifiers: ExposureModifiers = {},
  precomputedCurve?: HourlyDispersionPoint[],
): ExposureBaseline {
  const curve = precomputedCurve ?? computeHourlyDispersionCurve(location);
  const windows = deriveExposureWindows(curve);

  // 1. Near-road ambient enrichment
  const roadsideMult =
    household.housingType === 'ground_floor_roadside'
      ? location.dominantSource === 'traffic_nox'
        ? 1.12
        : 1.06
      : 1.0;

  // 2. Building envelope infiltration
  const coldStackDelta = clamp((15 - location.tempC) * 0.003, 0, 0.08);
  const draftyPenalty = household.heatingFuel === 'unheated_drafty' ? 0.04 : 0;
  const baseInfil =
    HOUSING_INFILTRATION[household.housingType] + coldStackDelta + draftyPenalty;
  const infilMult = clamp(modifiers.infiltrationMultiplier ?? 1, 0.30, 1.0);
  const effectiveInfil = clamp(baseInfil * infilMult, 0.20, 0.92);

  // 3. Combined indoor filtration removal efficiency
  const baseFiltEff =
    household.housingType === 'older_leaky_house'
      ? FILTRATION_LEAKY_EFF[household.filtration]
      : FILTRATION_BASE_EFF[household.filtration];
  const extraFiltEff = clamp(modifiers.extraFiltrationEff ?? 0, 0, 0.80);
  const combinedFiltEff = clamp(
    1 - (1 - baseFiltEff) * (1 - extraFiltEff),
    0,
    0.85,
  );

  // 4. Indoor cooking & heating increments (µg/m³)
  const sizeCookingScale = 0.85 + 0.05 * Math.min(household.householdSize, 6);
  const exhaustMult =
    household.kitchenExhaust === 'ducted_hood'
      ? 0.28
      : household.kitchenExhaust === 'recirculating_fan'
        ? 0.75
        : household.kitchenExhaust === 'window_only'
          ? location.pm25 > 100
            ? 0.74
            : 0.58
          : 1.0;

  const cookMult = clamp(modifiers.cookingEmissionMultiplier ?? 1, 0.15, 1.0);
  const heatMult = clamp(modifiers.heatingEmissionMultiplier ?? 1, 0.08, 1.0);

  const cookInc =
    COOKING_INCREMENT_BASE[household.cookingFuel] *
    sizeCookingScale *
    exhaustMult *
    cookMult;
  const heatInc = HEATING_INCREMENT_BASE[household.heatingFuel] * heatMult;

  const indoorPm25Raw =
    location.pm25 * roadsideMult * effectiveInfil * (1 - combinedFiltEff) +
    (cookInc + heatInc) * (1 - 0.35 * combinedFiltEff);
  const indoorPm25UgM3 = round1(Math.max(1, indoorPm25Raw));

  // 5. 24-hour activity-weighted inhaled PM2.5 dose (µg/day)
  const isWfh = household.commuteMode === 'remote_wfh' || household.commuteKmOneWay <= 0;
  const commuteHours = isWfh
    ? 0
    : clamp(
        (2 * household.commuteKmOneWay) / COMMUTE_SPEED_KMH[household.commuteMode],
        0.25,
        3.5,
      );

  const peakRushPm25 = meanForHours(curve, [7, 8, 9, 17, 18, 19]);
  const offPeakPm25 = meanForHours(curve, [11, 12, 13, 14, 15]);
  const baselineCommuteOutdoor =
    household.scheduleFlexibility === 'fixed_peak'
      ? peakRushPm25
      : household.scheduleFlexibility === 'flexible_offpeak'
        ? 0.5 * peakRushPm25 + 0.5 * offPeakPm25
        : offPeakPm25;

  const commuteOutdoorPm25 = modifiers.shiftCommuteToOffpeak
    ? Math.min(baselineCommuteOutdoor, offPeakPm25)
    : baselineCommuteOutdoor;

  const commuteExposureMult = clamp(modifiers.commuteExposureMultiplier ?? 1, 0.20, 1.0);
  const commuteDose =
    commuteHours *
    COMMUTE_VENTILATION_M3H[household.commuteMode] *
    commuteOutdoorPm25 *
    COMMUTE_CABIN_PENETRATION[household.commuteMode] *
    commuteExposureMult;

  const errandHours = household.commuteMode === 'remote_wfh' ? 0.90 : 0.75;
  const daytimeMeanPm25 = meanForHours(curve, [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  const errandOutdoorPm25 = modifiers.shiftErrandsToBestWindow
    ? Math.min(daytimeMeanPm25, windows.bestAvgPm25)
    : daytimeMeanPm25;
  const errandsExposureMult = clamp(modifiers.errandsExposureMultiplier ?? 1, 0.25, 1.0);
  const errandDose = errandHours * 1.20 * errandOutdoorPm25 * errandsExposureMult;

  const sleepHours = 8;
  const indoorAwakeHours = Math.max(0, 16 - commuteHours - errandHours);
  const indoorAwakeDose = indoorAwakeHours * 0.68 * indoorPm25UgM3;

  const sleepZoneMult = clamp(modifiers.sleepZoneMultiplier ?? 1, 0.55, 1.0);
  const sleepDose = sleepHours * 0.45 * (indoorPm25UgM3 * 0.92 * sleepZoneMult);

  let sensitivityMult = 1.0;
  if (household.sensitivity === 'asthma_copd' || household.hasChildren) {
    sensitivityMult = 1.15;
  } else if (
    household.sensitivity === 'cardiovascular_elderly' ||
    household.sensitivity === 'pregnant' ||
    household.hasElderly
  ) {
    sensitivityMult = 1.12;
  }

  const inhaledPm25UgDay = round1(
    Math.max(
      1,
      (commuteDose + errandDose + indoorAwakeDose + sleepDose) * sensitivityMult,
    ),
  );

  // 6. Household daily emissions (g PM2.5/day & kg CO2e/day)
  const commuteEmissionMult = clamp(modifiers.commuteEmissionMultiplier ?? 1, 0.15, 1.0);
  const commuteTripFactor =
    household.commuteMode === 'remote_wfh'
      ? 0
      : household.scheduleFlexibility === 'remote_capable'
        ? 0.60
        : 1.0;
  const dailyCommuteKm = 2 * household.commuteKmOneWay * commuteTripFactor;
  const commutePm25 =
    dailyCommuteKm * COMMUTE_PM25_G_PER_KM[household.commuteMode] * commuteEmissionMult;
  const commuteCo2e =
    dailyCommuteKm * COMMUTE_CO2E_KG_PER_KM[household.commuteMode] * commuteEmissionMult;

  const coldDemandFactor = clamp(1 + (14 - location.tempC) * 0.035, 0.55, 1.65);
  const heatingSizeScale = 0.85 + 0.08 * Math.min(household.householdSize, 6);
  const heatBase = HEATING_EMISSION_BASE[household.heatingFuel];
  const heatingPm25 = heatBase.pm25Grams * coldDemandFactor * heatingSizeScale * heatMult;
  const heatingCo2e = heatBase.co2eKg * coldDemandFactor * heatingSizeScale * heatMult;

  const cookBase = COOKING_EMISSION_BASE[household.cookingFuel];
  const cookingPm25 = cookBase.pm25Grams * sizeCookingScale * cookMult;
  const cookingCo2e = cookBase.co2eKg * sizeCookingScale * cookMult;

  // Baseline household errands, deliveries & local utility/waste footprint
  const errandsEmissionMult = clamp(modifiers.errandsEmissionMultiplier ?? 1, 0.25, 1.0);
  const errandsPm25 = 0.16 * Math.min(household.householdSize, 6) * errandsEmissionMult;
  const errandsCo2e = 0.42 * Math.min(household.householdSize, 6) * errandsEmissionMult;

  const householdPm25GramsDay = round2(
    commutePm25 + heatingPm25 + cookingPm25 + errandsPm25,
  );
  const householdCo2eKgDay = round2(
    commuteCo2e + heatingCo2e + cookingCo2e + errandsCo2e,
  );

  return {
    inhaledPm25UgDay,
    indoorPm25UgM3,
    householdPm25GramsDay,
    householdCo2eKgDay,
  };
}

// --- 4. Constraint-Aware Action Catalog & What-If Engine ---

interface ActionTemplate {
  id: string;
  category: RecommendationCategory;
  costTier: BudgetTier;
  isApplicable: (loc: LocationContext, hh: HouseholdProfile) => boolean;
  score: (loc: LocationContext, hh: HouseholdProfile) => number;
  modifiers: (loc: LocationContext, hh: HouseholdProfile) => ExposureModifiers;
  buildCopy: (
    loc: LocationContext,
    hh: HouseholdProfile,
    windows: ExposureWindows,
    impact: Omit<DirectImpact, 'causalExplanation'>,
  ) => {
    title: string;
    summary: string;
    timingOrTrigger: string;
    steps: string[];
    causalExplanation: string;
    feasibilityTag: string;
  };
}

const BUDGET_RANK: Record<BudgetTier, number> = {
  zero_cost: 0,
  low_cost_diy: 1,
  moderate_upgrade: 2,
};

function describeSensitivity(hh: HouseholdProfile): string {
  if (hh.sensitivity === 'asthma_copd' || hh.hasChildren) {
    return 'respiratory-sensitive children/asthma household members';
  }
  if (hh.sensitivity === 'cardiovascular_elderly' || hh.hasElderly) {
    return 'older cardiovascular-sensitive residents';
  }
  if (hh.sensitivity === 'pregnant') {
    return 'pregnancy-sensitive household members';
  }
  return `your ${hh.householdSize}-person household`;
}

function describeSourcePlain(source: DominantSmogSource): string {
  switch (source) {
    case 'traffic_nox':
      return 'roadway traffic and NOx-driven fine particulates';
    case 'solid_fuel_wood_coal':
      return 'residential wood, coal, and kerosene heating smoke';
    case 'regional_haze_biomass':
      return 'regional biomass haze and nocturnal smoke accumulation';
    case 'mixed_industrial':
      return 'mixed industrial, corridor diesel, and resuspended dust plumes';
  }
}

const ACTION_CATALOG: readonly ActionTemplate[] = [
  // ================= LOW-EMISSION DAILY ROUTINES =================
  {
    id: 'shift-errands-to-mixing-window',
    category: 'low_emission_routine',
    costTier: 'zero_cost',
    isApplicable: () => true,
    score: (loc, hh) =>
      86 +
      (loc.inversionPattern === 'nocturnal_morning' ? 10 : 4) +
      (hh.hasChildren || hh.hasElderly ? 6 : 0),
    modifiers: () => ({
      shiftErrandsToBestWindow: true,
      errandsExposureMultiplier: 0.85,
    }),
    buildCopy: (loc, hh, windows, impact) => ({
      title: `Shift Outdoor Errands to ${windows.bestOutdoorWindow.split(' (')[0]} Mixing Window`,
      summary: `Move daily walks, groceries, and school-zone stops out of ${loc.city}'s peak stagnation into the afternoon thermal dispersion window.`,
      timingOrTrigger: `Go outdoors only during ${windows.bestOutdoorWindow}; stay indoors during ${windows.peakRiskWindow}`,
      steps: [
        `Schedule errands, dog walks, or pharmacy stops strictly inside ${windows.bestOutdoorWindow}.`,
        `Keep windows shut and outdoor exertion paused throughout ${windows.peakRiskWindow}.`,
        `Monitor ${describeSensitivity(hh)} for breathlessness before any outdoor step when PM2.5 exceeds ${Math.round(loc.pm25)} µg/m³.`,
      ],
      causalExplanation: `Moving outdoor trips in ${loc.city} from daytime stagnation into ${windows.bestOutdoorWindow} lowers inhaled concentration during elevated breathing rates, saving ${impact.inhaledPm25SavedUgDay} µg/day (${impact.inhaledPm25ReductionPct}%) for ${describeSensitivity(hh)}.`,
      feasibilityTag: 'Zero-cost · Schedule shift',
    }),
  },
  {
    id: 'offpeak-commute-shift',
    category: 'low_emission_routine',
    costTier: 'zero_cost',
    isApplicable: (_loc, hh) =>
      hh.commuteMode !== 'remote_wfh' &&
      hh.commuteKmOneWay > 0 &&
      hh.scheduleFlexibility !== 'fixed_peak',
    score: (loc, hh) =>
      84 +
      (loc.dominantSource === 'traffic_nox' ? 12 : 4) +
      Math.min(10, Math.round(hh.commuteKmOneWay / 2)),
    modifiers: () => ({
      shiftCommuteToOffpeak: true,
      commuteExposureMultiplier: 0.88,
      commuteEmissionMultiplier: 0.88,
    }),
    buildCopy: (loc, hh, windows, impact) => ({
      title: 'Move Commute Departures Off Peak Inversion Rush',
      summary: `Use your ${hh.scheduleFlexibility === 'remote_capable' ? 'remote-capable' : 'flexible'} schedule to travel outside the 07:30–10:00 and 17:30–20:00 ${loc.city} traffic plume.`,
      timingOrTrigger: `Depart after 10:15 and return before 16:45 (avoiding ${windows.peakRiskWindow})`,
      steps: [
        `Shift your ${hh.commuteKmOneWay} km one-way trip out of peak morning/evening cold-trap traffic.`,
        'Avoid stop-and-go intersections where exhaust concentrations spike inside cabins and roadside lanes.',
        'Pre-cool/clear your route timing when forecast humidity exceeds 70% and traps exhaust close to street level.',
      ],
      causalExplanation: `Off-peak travel in ${loc.city} avoids trapped ${describeSourcePlain(loc.dominantSource)} during ${windows.peakRiskWindow} and reduces stop-start fuel burn, cutting daily inhaled dose by ${impact.inhaledPm25SavedUgDay} µg/day and avoiding ${impact.avoidedPm25GramsDay} g PM2.5/day.`,
      feasibilityTag: 'Zero-cost · Timing change',
    }),
  },
  {
    id: 'halt-solid-fuel-during-peak',
    category: 'low_emission_routine',
    costTier: 'zero_cost',
    isApplicable: (_loc, hh) =>
      hh.heatingFuel === 'wood_fireplace_stove' ||
      hh.heatingFuel === 'coal_kerosene_heater',
    score: (loc, hh) =>
      96 +
      (loc.inversionPattern === 'persistent_basin' ? 8 : 4) +
      (hh.heatingFuel === 'coal_kerosene_heater' ? 6 : 2),
    modifiers: () => ({
      heatingEmissionMultiplier: 0.35,
      infiltrationMultiplier: 0.94,
    }),
    buildCopy: (loc, hh, windows, impact) => ({
      title: 'Pause Solid-Fuel Burning During Inversion Advisories',
      summary: `Suspend ${hh.heatingFuel === 'coal_kerosene_heater' ? 'coal/kerosene heater' : 'wood stove/fireplace'} operation during ${windows.peakRiskWindow} and retain existing indoor warmth by closing internal zones.`,
      timingOrTrigger: `Zero-burn rule whenever ${loc.city} PM2.5 >= 55 µg/m³ or during ${windows.peakRiskWindow}`,
      steps: [
        'Extinguish solid-fuel fires before evening inversion locks cold air over the neighborhood.',
        'Wear layered wool/fleece indoors and heat only the occupied living/sleeping zone with non-combustion warmth.',
        'Keep flue dampers tightly shut when unlit so cold downdraft smoke from neighbors cannot seep inside.',
      ],
      causalExplanation: `Indoor solid-fuel burning adds direct fine soot inside your home while pouring plumes into ${loc.neighborhood}, ${loc.city}. Halting peak-inversion burns drops indoor PM2.5 to ${impact.indoorPm25AfterUgM3} µg/m³ and avoids ${impact.avoidedPm25GramsDay} g PM2.5/day.`,
      feasibilityTag: 'Zero-cost · Immediate cut',
    }),
  },
  {
    id: 'batch-cooking-thermal-shift',
    category: 'low_emission_routine',
    costTier: 'zero_cost',
    isApplicable: () => true,
    score: (_loc, hh) =>
      72 +
      (hh.cookingFuel === 'solid_biomass'
        ? 18
        : hh.cookingFuel === 'lpg_cylinder' || hh.cookingFuel === 'piped_gas'
          ? 10
          : 2) +
      (hh.kitchenExhaust === 'none' ? 8 : 0),
    modifiers: () => ({
      cookingEmissionMultiplier: 0.72,
    }),
    buildCopy: (loc, hh, windows, impact) => ({
      title: 'Batch-Cook in Midday Dispersion & Use Tight Pot Lids',
      summary: `Consolidate frying/simmering into one midday session inside ${windows.bestOutdoorWindow} instead of multiple evening cycles during ${loc.city}'s stagnant air.`,
      timingOrTrigger: `Cook main hot meals during ${windows.bestOutdoorWindow}; reheat briefly with lids sealed at night`,
      steps: [
        `Prepare grains, soups, and stews in one midday batch on ${hh.cookingFuel.replaceAll('_', ' ')}.`,
        'Keep tight lids on pots to shorten burner runtime by ~25–30% and curb ultrafine cooking aerosols.',
        'Avoid high-temperature evening pan-frying when outside air cannot dilute vented smoke.',
      ],
      causalExplanation: `Concentrating burner use into one covered midday cycle cuts indoor combustion spikes when ${loc.city} nocturnal air is trapped, bringing indoor PM2.5 to ${impact.indoorPm25AfterUgM3} µg/m³ and saving ${impact.inhaledPm25SavedUgDay} µg/day inhaled.`,
      feasibilityTag: 'Zero-cost · Routine habit',
    }),
  },
  {
    id: 'no-idle-errand-consolidation',
    category: 'low_emission_routine',
    costTier: 'zero_cost',
    isApplicable: (_loc, hh) =>
      hh.commuteMode === 'car_solo' || hh.commuteMode === 'two_wheeler',
    score: (loc) => 78 + (loc.dominantSource === 'traffic_nox' ? 10 : 3),
    modifiers: () => ({
      commuteEmissionMultiplier: 0.84,
      errandsEmissionMultiplier: 0.75,
      commuteExposureMultiplier: 0.94,
    }),
    buildCopy: (loc, hh, _windows, impact) => ({
      title: 'Zero-Idle Cold-Start & Single-Loop Errand Protocol',
      summary: `Combine ${hh.commuteKmOneWay} km vehicle trips into one warm-engine loop and shut off the engine at any >15-second stop.`,
      timingOrTrigger: 'Every vehicle departure while winter temps stay below 15°C',
      steps: [
        'Turn off the engine at school drop-offs, railway crossings, and curbside waits longer than 15 seconds.',
        'Chain errands onto the end of a warm-engine trip because cold catalytic converters emit disproportionate PM2.5/NOx in the first 3 km.',
        'Switch cabin ventilation to closed recirculation before approaching congested intersections.',
      ],
      causalExplanation: `Cold starts and idling in ${loc.city} (${loc.tempC}°C winter air) emit concentrated unburned hydrocarbons and NOx. Consolidating loops avoids ${impact.avoidedPm25GramsDay} g PM2.5/day and ${impact.avoidedCo2eKgDay} kg CO2e/day.`,
      feasibilityTag: 'Zero-cost · Driver habit',
    }),
  },
  {
    id: 'n95-commute-mask-protocol',
    category: 'low_emission_routine',
    costTier: 'low_cost_diy',
    isApplicable: (loc, hh) =>
      (hh.commuteMode !== 'remote_wfh' && hh.commuteKmOneWay > 0) ||
      loc.pm25 >= 75,
    score: (loc, hh) =>
      82 +
      (loc.pm25 >= 150 ? 14 : 5) +
      (hh.commuteMode === 'two_wheeler' || hh.commuteMode === 'walking_cycling'
        ? 12
        : 0),
    modifiers: () => ({
      commuteExposureMultiplier: 0.42,
      errandsExposureMultiplier: 0.50,
    }),
    buildCopy: (loc, hh, windows, impact) => ({
      title: 'Fit-Tested N95/FFP2 Respirator on High-Smog Transit',
      summary: `Wear a snug N95/KF94/FFP2 mask during outdoor walks and ${hh.commuteMode.replaceAll('_', ' ')} commutes when ${loc.city} PM2.5 reaches ${Math.round(loc.pm25)} µg/m³.`,
      timingOrTrigger: `Mandatory outdoors whenever PM2.5 >= 75 µg/m³ or during ${windows.peakRiskWindow}`,
      steps: [
        'Pinch the nose bridge wire firmly and check that glasses do not fog (a seal leak bypasses filtration).',
        'Store the respirator in a breathable paper bag between commutes and replace when straps loosen or breathing resistance rises.',
        'Never rely on single-layer cloth or loose surgical masks for sub-2.5 µm combustion smoke.',
      ],
      causalExplanation: `A properly sealed N95/FFP2 filters >90% of inhaled PM2.5 during ${loc.city} outdoor transit, cutting ${describeSensitivity(hh)} exposure by ${impact.inhaledPm25SavedUgDay} µg/day (${impact.inhaledPm25ReductionPct}%).`,
      feasibilityTag: 'Low-cost DIY · Personal gear',
    }),
  },

  // ================= INDOOR AIR QUALITY HACKS =================
  {
    id: 'inversion-window-seal-and-purge',
    category: 'indoor_air_hack',
    costTier: 'zero_cost',
    isApplicable: () => true,
    score: (loc, hh) =>
      88 +
      (hh.housingType === 'older_leaky_house' ||
      hh.housingType === 'ground_floor_roadside'
        ? 8
        : 3) +
      (loc.pm25 >= 120 ? 6 : 0),
    modifiers: () => ({
      infiltrationMultiplier: 0.78,
    }),
    buildCopy: (loc, hh, windows, impact) => ({
      title: 'Peak-Inversion Seal & Towel Draft-Stopper Routine',
      summary: `Close exterior openings and block under-door gaps before ${windows.peakRiskWindow} traps ${describeSourcePlain(loc.dominantSource)} against ${hh.housingType.replaceAll('_', ' ')} walls.`,
      timingOrTrigger: `Seal tightly 30 minutes before ${windows.peakRiskWindow}; brief 10-min purge only if indoor smoke builds during ${windows.bestOutdoorWindow}`,
      steps: [
        'Latch street-facing windows and slide rolled damp towels or draft stoppers along exterior door thresholds.',
        'Cover unused wall vents or unsealed window air-conditioner gaps with temporary tape/cardboard.',
        `Only crack leeward (non-street-facing) windows briefly during ${windows.bestOutdoorWindow} when ${loc.pm25 < 90 ? 'afternoon air clears' : 'indoor cooking fumes must be cleared'}.`,
      ],
      causalExplanation: `Cutting ${loc.city} outdoor infiltration across your ${hh.housingType.replaceAll('_', ' ')} lowers indoor PM2.5 from outdoor intrusion to ${impact.indoorPm25AfterUgM3} µg/m³, sparing ${impact.inhaledPm25SavedUgDay} µg/day inhaled.`,
      feasibilityTag: 'Zero-cost · Immediate seal',
    }),
  },
  {
    id: 'bedroom-clean-zone-isolation',
    category: 'indoor_air_hack',
    costTier: 'zero_cost',
    isApplicable: () => true,
    score: (loc, hh) =>
      84 +
      (hh.sensitivity !== 'none' || hh.hasChildren || hh.hasElderly ? 10 : 2) +
      (loc.pm25 >= 150 ? 5 : 0),
    modifiers: () => ({
      sleepZoneMultiplier: 0.78,
      infiltrationMultiplier: 0.92,
    }),
    buildCopy: (loc, hh, _windows, impact) => ({
      title: 'Interior Clean-Air Sleeping Zone & Wet-Dusting Reset',
      summary: `Create a low-infiltration sleeping sanctuary in an interior/rear room away from street canyons and wet-wipe settled dust instead of dry sweeping.`,
      timingOrTrigger: 'Every evening 1 hour before sleep and morning damp-wipe cleanup',
      steps: [
        'Choose a bedroom farthest from arterial roads and shut interior connecting doors before dusk.',
        hh.filtration !== 'none'
          ? 'Move your purifier into the closed bedroom 60 minutes before bedtime so clean air concentrates in one room.'
          : 'Hang damp cotton sheets or curtains near window seams overnight to catch coarse infiltrated particles without adding indoor combustion.',
        'Damp-mop hard floors and wipe sills with a wet microfiber cloth; dry brooms re-loft settled PM2.5.',
      ],
      causalExplanation: `Humans spend ~8 hours breathing overnight. Isolating the bedroom from street/kitchen air lowers sleeping exposure and trims overall indoor dose by ${impact.inhaledPm25SavedUgDay} µg/day in ${loc.city}.`,
      feasibilityTag: 'Zero-cost · Sleep protection',
    }),
  },
  {
    id: 'cross-draft-cooking-isolation',
    category: 'indoor_air_hack',
    costTier: 'zero_cost',
    isApplicable: () => true,
    score: (_loc, hh) =>
      76 +
      (hh.kitchenExhaust === 'none' || hh.kitchenExhaust === 'window_only'
        ? 12
        : 4) +
      (hh.cookingFuel !== 'induction_electric' ? 8 : 0),
    modifiers: () => ({
      cookingEmissionMultiplier: 0.76,
    }),
    buildCopy: (loc, hh, _windows, impact) => ({
      title: 'Closed-Door Kitchen Containment & Burner Exhaust Discipline',
      summary: `Isolate kitchen plumes from living/sleeping rooms and maximize ${hh.kitchenExhaust === 'ducted_hood' ? 'ducted hood' : 'targeted exhaust'} capture during every meal.`,
      timingOrTrigger: 'Activate before igniting burners and keep running 15 minutes post-cooking',
      steps: [
        'Shut doors between the kitchen and bedrooms/living area before turning on heat.',
        hh.kitchenExhaust === 'ducted_hood'
          ? 'Use back burners under the deepest part of your ducted hood on medium-high fan speed.'
          : 'Place an existing pedestal/table fan pointing outward at a single cracked kitchen window during cooking, then re-seal immediately after.',
        'Keep kitchen grease screens clean so airflow does not stall during heavy winter cooking.',
      ],
      causalExplanation: `Unvented cooking spikes indoor PM2.5 above outdoor ${loc.city} smog within minutes. Containing and exhausting plumes lowers 24h indoor average to ${impact.indoorPm25AfterUgM3} µg/m³.`,
      feasibilityTag: 'Zero-cost · Source control',
    }),
  },
  {
    id: 'diy-corsi-rosenthal-box-fan',
    category: 'indoor_air_hack',
    costTier: 'low_cost_diy',
    isApplicable: (_loc, hh) => hh.filtration === 'none',
    score: (loc, hh) =>
      95 +
      (loc.pm25 >= 100 ? 8 : 3) +
      (hh.sensitivity !== 'none' ? 5 : 0),
    modifiers: () => ({
      extraFiltrationEff: 0.52,
    }),
    buildCopy: (loc, hh, _windows, impact) => ({
      title: 'Build a MERV-13 Corsi-Rosenthal Box Fan Purifier',
      summary: `Tape four 20×20 MERV-13 furnace filters and a cardboard shroud onto a standard box fan for high-CADR whole-room cleaning in ${loc.city}.`,
      timingOrTrigger: 'Run continuously on low/medium while indoors, especially overnight and during peak inversion',
      steps: [
        'Tape four MERV-13 filters into a cube (arrows pointing inward) with a cardboard bottom and box fan sealed on top.',
        'Add a triangular cardboard shroud over the fan corners so clean air exits upward without backflow.',
        'Position in the central living space by day and move into the closed bedroom at night for ' + describeSensitivity(hh) + '.',
      ],
      causalExplanation: `With zero current filtration in your ${loc.city} ${hh.housingType.replaceAll('_', ' ')}, a DIY MERV-13 cube removes ~52% of infiltrated and indoor PM2.5, dropping indoor air to ${impact.indoorPm25AfterUgM3} µg/m³ (${impact.inhaledPm25ReductionPct}% lower inhaled dose).`,
      feasibilityTag: 'Low-cost DIY · High CADR',
    }),
  },
  {
    id: 'diy-window-weatherstripping-kit',
    category: 'indoor_air_hack',
    costTier: 'low_cost_diy',
    isApplicable: (_loc, hh) =>
      hh.housingType === 'older_leaky_house' ||
      hh.housingType === 'ground_floor_roadside' ||
      hh.heatingFuel === 'unheated_drafty',
    score: (loc) => 85 + (loc.tempC <= 5 ? 8 : 2),
    modifiers: () => ({
      infiltrationMultiplier: 0.72,
      heatingEmissionMultiplier: 0.90,
    }),
    buildCopy: (loc, hh, _windows, impact) => ({
      title: 'Foam Weatherstripping & Door-Sweep Envelope Retrofit',
      summary: `Seal leaky sashes, door frames, and roadside window gaps to stop cold ${loc.tempC}°C stack-effect smog infiltration.`,
      timingOrTrigger: 'One-time 45-minute weekend installation before the next cold snap',
      steps: [
        'Apply adhesive EPDM foam tape along window meeting rails and outer casements.',
        'Screw or stick rubber door sweeps across the bottom of exterior and stairwell doors.',
        'Seal electrical outlet gaskets on exterior walls to cut hidden cold-air leaks.',
      ],
      causalExplanation: `Cold outdoor air in ${loc.city} (${loc.tempC}°C) drives stack-effect suction into ${hh.housingType.replaceAll('_', ' ')} envelopes. Tightening perimeter leaks drops indoor PM2.5 to ${impact.indoorPm25AfterUgM3} µg/m³ and trims heating fuel demand.`,
      feasibilityTag: 'Low-cost DIY · Envelope fix',
    }),
  },
  {
    id: 'hepa-bedroom-deployment',
    category: 'indoor_air_hack',
    costTier: 'moderate_upgrade',
    isApplicable: (_loc, hh) =>
      hh.filtration === 'none' || hh.filtration === 'diy_box_fan',
    score: (loc, hh) =>
      86 +
      (hh.sensitivity !== 'none' || hh.hasChildren || hh.hasElderly ? 10 : 0) +
      (loc.pm25 >= 150 ? 6 : 0),
    modifiers: () => ({
      extraFiltrationEff: 0.62,
      sleepZoneMultiplier: 0.85,
    }),
    buildCopy: (loc, hh, _windows, impact) => ({
      title: 'Deploy True-HEPA (H13) Purifier Sized for 4–5 ACH',
      summary: `Install a quiet, non-ionizing true-HEPA unit in the main living/sleeping zone to maintain clean indoor air even when ${loc.city} PM2.5 spikes above ${Math.round(loc.pm25)} µg/m³.`,
      timingOrTrigger: 'Run 24/7 on medium/auto (disable any built-in ionizer/ozone mode)',
      steps: [
        'Verify CADR matches room area (aim for >= 4 air changes per hour) and pick a unit with zero ozone/ionizer emission.',
        'Place 30 cm away from walls or curtains so intake grilles draw freely across the room.',
        'Vacuum the washable pre-filter every 2 weeks during severe winter haze.',
      ],
      causalExplanation: `Continuous H13 mechanical filtration scrubs sub-micron combustion particles before inhalation, lowering indoor PM2.5 to ${impact.indoorPm25AfterUgM3} µg/m³ and saving ${impact.inhaledPm25SavedUgDay} µg/day for ${describeSensitivity(hh)}.`,
      feasibilityTag: 'Moderate upgrade · 24/7 H13',
    }),
  },

  // ================= SUSTAINABLE ALTERNATIVES =================
  {
    id: 'carpool-transit-commute-swap',
    category: 'sustainable_alternative',
    costTier: 'zero_cost',
    isApplicable: (_loc, hh) =>
      (hh.commuteMode === 'car_solo' ||
        hh.commuteMode === 'two_wheeler' ||
        hh.commuteMode === 'diesel_bus') &&
      hh.commuteKmOneWay > 0,
    score: (loc, hh) =>
      90 +
      (loc.dominantSource === 'traffic_nox' ? 12 : 4) +
      Math.min(10, Math.round(hh.commuteKmOneWay / 2)),
    modifiers: (_loc, hh) => ({
      commuteEmissionMultiplier: hh.commuteMode === 'car_solo' ? 0.38 : 0.45,
      commuteExposureMultiplier: hh.commuteMode === 'two_wheeler' ? 0.58 : 0.80,
      shiftCommuteToOffpeak: true,
    }),
    buildCopy: (loc, hh, _windows, impact) => ({
      title: 'Swap Solo Commute for Neighborhood Carpool Pod or Electric Rail',
      summary: `Replace solo ${hh.commuteMode.replaceAll('_', ' ')} trips (${hh.commuteKmOneWay} km each way) with a shared carpool rotation or electric metro/rail corridor on smog alert days.`,
      timingOrTrigger: `Activate whenever ${loc.city} AQI exceeds 150 or during winter weekdays`,
      steps: [
        'Pair with 2–3 neighborhood commuters on the same corridor to cut vehicle-kilometers by 66–75%.',
        hh.commuteMode === 'two_wheeler'
          ? 'Switch from open two-wheeler lanes (1.45× roadside plume exposure) to enclosed transit or rail cabins.'
          : 'Use electric rail/metro legs where available and walk feeder blocks during off-peak hours.',
        'Share pickup schedules via your neighborhood hub so school and office runs combine cleanly.',
      ],
      causalExplanation: `Taking solo combustion vehicles off ${loc.neighborhood}, ${loc.city} roads directly cuts tailpipe PM2.5 and NOx precursors, avoiding ${impact.avoidedPm25GramsDay} g PM2.5/day and ${impact.avoidedCo2eKgDay} kg CO2e/day while trimming commute exposure.`,
      feasibilityTag: 'Zero-cost · Mode shift',
    }),
  },
  {
    id: 'low-emission-errand-walking-loop',
    category: 'sustainable_alternative',
    costTier: 'zero_cost',
    isApplicable: () => true,
    score: (loc) => 75 + (loc.dominantSource === 'traffic_nox' ? 8 : 3),
    modifiers: () => ({
      errandsEmissionMultiplier: 0.50,
      shiftErrandsToBestWindow: true,
    }),
    buildCopy: (loc, hh, windows, impact) => ({
      title: 'Zero-Emission Midday Errand Loop & Consolidated Deliveries',
      summary: `Replace short combustion trips and fragmented courier drop-offs with one bundled pickup inside ${windows.bestOutdoorWindow}.`,
      timingOrTrigger: `Consolidate weekly deliveries & local trips inside ${windows.bestOutdoorWindow}`,
      steps: [
        'Bundle online/grocery orders into a single weekly delivery day to cut diesel van stop-starts on residential streets.',
        'Walk or use an existing bicycle/transit pass for trips under 2 km strictly within the midday dispersion trough.',
        `Coordinate shared pickup runs with neighbors in ${loc.neighborhood} for ${hh.householdSize}-person household staples.`,
      ],
      causalExplanation: `Eliminating short cold-start courier and errand trips reduces street-level exhaust in ${loc.neighborhood}, ${loc.city}, avoiding ${impact.avoidedPm25GramsDay} g PM2.5/day and ${impact.avoidedCo2eKgDay} kg CO2e/day.`,
      feasibilityTag: 'Zero-cost · Clean mobility',
    }),
  },
  {
    id: 'passive-thermal-zoning-and-draft-curtains',
    category: 'sustainable_alternative',
    costTier: 'zero_cost',
    isApplicable: () => true,
    score: (loc, hh) =>
      77 +
      (hh.heatingFuel === 'wood_fireplace_stove' ||
      hh.heatingFuel === 'coal_kerosene_heater' ||
      hh.heatingFuel === 'piped_gas_central'
        ? 12
        : 3) +
      (loc.tempC <= 8 ? 6 : 0),
    modifiers: () => ({
      heatingEmissionMultiplier: 0.72,
      infiltrationMultiplier: 0.90,
    }),
    buildCopy: (loc, _hh, _windows, impact) => ({
      title: 'Passive Solar Thermal Zoning & Heavy Dusk Curtains',
      summary: `Capture afternoon sun through south/west windows, close heavy curtains at sunset, and zone off unused rooms to cut winter heating fuel demand without new equipment.`,
      timingOrTrigger: 'Open blinds 11:00–15:30 for solar gain; seal curtains & unused room doors by 16:30',
      steps: [
        'Open curtains on sunny windows during midday warmth, then draw heavy curtains before sunset to slow window heat loss.',
        'Shut doors and vents to guest or storage rooms so heating concentrates in active living zones.',
        'Trim thermostat/burner intensity by 2°C and pair with warm indoor footwear and throws.',
      ],
      causalExplanation: `Lowering winter heating load directly reduces fuel combustion emissions (${impact.avoidedPm25GramsDay} g PM2.5/day and ${impact.avoidedCo2eKgDay} kg CO2e/day saved) while keeping ${loc.city} inversion smoke outside closed window drapes.`,
      feasibilityTag: 'Zero-cost · Passive energy',
    }),
  },
  {
    id: 'community-carpool-and-no-burn-pact',
    category: 'sustainable_alternative',
    costTier: 'zero_cost',
    isApplicable: () => true,
    score: (loc) =>
      74 +
      (loc.dominantSource === 'regional_haze_biomass' ||
      loc.dominantSource === 'solid_fuel_wood_coal'
        ? 10
        : 4),
    modifiers: () => ({
      errandsEmissionMultiplier: 0.65,
      heatingEmissionMultiplier: 0.88,
    }),
    buildCopy: (loc, hh, _windows, impact) => ({
      title: 'Zero-Burn Leaf Mulching & Shared-Run Household Pact',
      summary: `Compost or mulch winter garden/household trimmings instead of open burning and share local errands across ${loc.neighborhood} households.`,
      timingOrTrigger: 'All winter months when stagnant boundary layers trap neighborhood smoke',
      steps: [
        'Bag or trench dry leaves as garden mulch instead of pile-burning (one backyard leaf fire equals dozens of car-days of PM2.5).',
        'Share a weekly bulk grocery or school-run list with 2 neighboring families.',
        `Log ${hh.householdSize}-person household actions in the Community Hub to multiply block-level corridor gains.`,
      ],
      causalExplanation: `Preventing open biomass burning and redundant neighborhood drives cuts direct neighborhood soot emissions by ${impact.avoidedPm25GramsDay} g PM2.5/day and ${impact.avoidedCo2eKgDay} kg CO2e/day in ${loc.city}.`,
      feasibilityTag: 'Zero-cost · Civic shift',
    }),
  },
  {
    id: 'recirculate-cabin-and-transit-upgrade',
    category: 'sustainable_alternative',
    costTier: 'low_cost_diy',
    isApplicable: (_loc, hh) =>
      hh.commuteMode === 'car_solo' ||
      hh.commuteMode === 'two_wheeler' ||
      hh.commuteMode === 'diesel_bus',
    score: (loc) => 79 + (loc.dominantSource === 'traffic_nox' ? 10 : 4),
    modifiers: () => ({
      commuteExposureMultiplier: 0.68,
      commuteEmissionMultiplier: 0.72,
    }),
    buildCopy: (loc, hh, _windows, impact) => ({
      title: 'Carbon-HEPA Cabin Filter & Off-Peak Rail Pass Blend',
      summary: `Upgrade vehicle cabin filtration to activated-carbon HEPA or shift 2 days/week to regional transit along ${loc.city} arteries.`,
      timingOrTrigger: 'Replace clogged cabin filter this week; use closed-loop recirculation on highways',
      steps: [
        'Swap basic paper cabin filters for an activated-carbon particulate element to trap both PM2.5 and NO2.',
        `Substitute two ${hh.commuteKmOneWay} km weekday runs with electric metro/rail or shared express shuttle.`,
        'Briefly purge cabin air on clean side streets every 25 minutes so CO2 does not build up.',
      ],
      causalExplanation: `Combining two weekly transit shifts with sealed cabin filtration in ${loc.city} reduces both tailpipe output (${impact.avoidedPm25GramsDay} g PM2.5/day, ${impact.avoidedCo2eKgDay} kg CO2e/day) and commuter lung dose (${impact.inhaledPm25SavedUgDay} µg/day saved).`,
      feasibilityTag: 'Low-cost DIY · Commute upgrade',
    }),
  },
  {
    id: 'induction-portable-cooktop-upgrade',
    category: 'sustainable_alternative',
    costTier: 'moderate_upgrade',
    isApplicable: (_loc, hh) => hh.cookingFuel !== 'induction_electric',
    score: (_loc, hh) =>
      88 +
      (hh.cookingFuel === 'solid_biomass'
        ? 16
        : hh.cookingFuel === 'lpg_cylinder'
          ? 8
          : 5) +
      (hh.kitchenExhaust === 'none' ? 6 : 0),
    modifiers: () => ({
      cookingEmissionMultiplier: 0.22,
    }),
    buildCopy: (loc, hh, _windows, impact) => ({
      title: 'Portable Single-Burner Induction Hob for Daily Meals',
      summary: `Shift boiling, curries, and pan cooking off ${hh.cookingFuel.replaceAll('_', ' ')} onto a plug-in induction hob to eliminate indoor combustion soot and NO2.`,
      timingOrTrigger: 'Use for all daily tea, boiling, and weeknight meals',
      steps: [
        'Place a magnetic-base induction hob on your existing counter (works with cast iron and magnetic stainless pots).',
        'Reserve existing burners only for occasional specialty dishes with maximum kitchen ventilation.',
        `Eliminates combustion moisture and fine particulates inside ${loc.city} sealed winter kitchens.`,
      ],
      causalExplanation: `Replacing ${hh.cookingFuel.replaceAll('_', ' ')} flames with electric induction in ${loc.city} removes indoor flame soot at the source, dropping indoor PM2.5 to ${impact.indoorPm25AfterUgM3} µg/m³ and avoiding ${impact.avoidedPm25GramsDay} g PM2.5/day.`,
      feasibilityTag: 'Moderate upgrade · Clean cooking',
    }),
  },
  {
    id: 'clean-electric-heat-pump-transition',
    category: 'sustainable_alternative',
    costTier: 'moderate_upgrade',
    isApplicable: (_loc, hh) =>
      hh.heatingFuel === 'wood_fireplace_stove' ||
      hh.heatingFuel === 'coal_kerosene_heater' ||
      hh.heatingFuel === 'piped_gas_central',
    score: (loc, hh) =>
      92 +
      (hh.heatingFuel === 'coal_kerosene_heater' ||
      hh.heatingFuel === 'wood_fireplace_stove'
        ? 12
        : 2) +
      (loc.dominantSource === 'solid_fuel_wood_coal' ? 8 : 0),
    modifiers: () => ({
      heatingEmissionMultiplier: 0.14,
    }),
    buildCopy: (loc, hh, _windows, impact) => ({
      title: 'Transition Primary Winter Space Heat to Electric Heat Pump',
      summary: `Replace ${hh.heatingFuel.replaceAll('_', ' ')} combustion with a high-COP split heat pump or oil-filled radiant zone heater to end indoor/outdoor smoke emissions.`,
      timingOrTrigger: 'Primary heating baseline throughout winter cold spells',
      steps: [
        'Size a cold-climate inverter heat pump (or zoned electric radiant backup) for the main living room first.',
        'Decommission unvented kerosene/coal heaters completely to stop indoor CO, NO2, and PM2.5.',
        `Pairs with sealed windows so ${loc.city} inversion air stays out while indoor warmth stays even.`,
      ],
      causalExplanation: `Moving from ${hh.heatingFuel.replaceAll('_', ' ')} to flameless electric heat in ${loc.city} eliminates direct combustion smoke, cutting household emissions by ${impact.avoidedPm25GramsDay} g PM2.5/day and ${impact.avoidedCo2eKgDay} kg CO2e/day.`,
      feasibilityTag: 'Moderate upgrade · Zero-smoke heat',
    }),
  },
];

function mergeModifiers(modsList: ExposureModifiers[]): ExposureModifiers {
  const merged: ExposureModifiers = {
    infiltrationMultiplier: 1,
    extraFiltrationEff: 0,
    sleepZoneMultiplier: 1,
    cookingEmissionMultiplier: 1,
    heatingEmissionMultiplier: 1,
    commuteEmissionMultiplier: 1,
    errandsEmissionMultiplier: 1,
    commuteExposureMultiplier: 1,
    errandsExposureMultiplier: 1,
    shiftCommuteToOffpeak: false,
    shiftErrandsToBestWindow: false,
  };

  for (const m of modsList) {
    if (m.infiltrationMultiplier !== undefined) {
      merged.infiltrationMultiplier =
        (merged.infiltrationMultiplier ?? 1) * m.infiltrationMultiplier;
    }
    if (m.extraFiltrationEff !== undefined) {
      const prev = merged.extraFiltrationEff ?? 0;
      merged.extraFiltrationEff = 1 - (1 - prev) * (1 - m.extraFiltrationEff);
    }
    if (m.sleepZoneMultiplier !== undefined) {
      merged.sleepZoneMultiplier =
        (merged.sleepZoneMultiplier ?? 1) * m.sleepZoneMultiplier;
    }
    if (m.cookingEmissionMultiplier !== undefined) {
      merged.cookingEmissionMultiplier =
        (merged.cookingEmissionMultiplier ?? 1) * m.cookingEmissionMultiplier;
    }
    if (m.heatingEmissionMultiplier !== undefined) {
      merged.heatingEmissionMultiplier =
        (merged.heatingEmissionMultiplier ?? 1) * m.heatingEmissionMultiplier;
    }
    if (m.commuteEmissionMultiplier !== undefined) {
      merged.commuteEmissionMultiplier =
        (merged.commuteEmissionMultiplier ?? 1) * m.commuteEmissionMultiplier;
    }
    if (m.errandsEmissionMultiplier !== undefined) {
      merged.errandsEmissionMultiplier =
        (merged.errandsEmissionMultiplier ?? 1) * m.errandsEmissionMultiplier;
    }
    if (m.commuteExposureMultiplier !== undefined) {
      merged.commuteExposureMultiplier =
        (merged.commuteExposureMultiplier ?? 1) * m.commuteExposureMultiplier;
    }
    if (m.errandsExposureMultiplier !== undefined) {
      merged.errandsExposureMultiplier =
        (merged.errandsExposureMultiplier ?? 1) * m.errandsExposureMultiplier;
    }
    if (m.shiftCommuteToOffpeak) {
      merged.shiftCommuteToOffpeak = true;
    }
    if (m.shiftErrandsToBestWindow) {
      merged.shiftErrandsToBestWindow = true;
    }
  }

  return merged;
}

interface ScoredCandidate {
  item: RecommendationItem;
  modifiers: ExposureModifiers;
  relevanceScore: number;
}

function buildScoredCandidates(
  location: LocationContext,
  household: HouseholdProfile,
  curve: HourlyDispersionPoint[],
  windows: ExposureWindows,
  baseline: ExposureBaseline,
): ScoredCandidate[] {
  const maxBudget = BUDGET_RANK[household.budgetTier];

  const eligible = ACTION_CATALOG.filter(
    (tpl) =>
      BUDGET_RANK[tpl.costTier] <= maxBudget &&
      tpl.isApplicable(location, household),
  );

  const scored: ScoredCandidate[] = eligible.map((tpl) => {
    const mods = tpl.modifiers(location, household);
    const afterSingle = computeExposureSnapshot(location, household, mods, curve);

    const savedUg = Math.max(
      0,
      round1(baseline.inhaledPm25UgDay - afterSingle.inhaledPm25UgDay),
    );
    const rawPct =
      baseline.inhaledPm25UgDay > 0
        ? (savedUg / baseline.inhaledPm25UgDay) * 100
        : 0;
    const inhaledPm25ReductionPct = round1(clamp(rawPct, 0, 94.9));
    const avoidedPm25GramsDay = Math.max(
      0,
      round2(baseline.householdPm25GramsDay - afterSingle.householdPm25GramsDay),
    );
    const avoidedCo2eKgDay = Math.max(
      0,
      round2(baseline.householdCo2eKgDay - afterSingle.householdCo2eKgDay),
    );

    const copy = tpl.buildCopy(location, household, windows, {
      inhaledPm25ReductionPct,
      inhaledPm25SavedUgDay: savedUg,
      indoorPm25AfterUgM3: afterSingle.indoorPm25UgM3,
      avoidedPm25GramsDay,
      avoidedCo2eKgDay,
    });

    const baseScore = tpl.score(location, household);
    const impactBonus = inhaledPm25ReductionPct * 0.4 + avoidedPm25GramsDay * 0.5;
    const relevanceScore = round2(baseScore + impactBonus);

    return {
      item: {
        id: tpl.id,
        category: tpl.category,
        title: copy.title,
        summary: copy.summary,
        timingOrTrigger: copy.timingOrTrigger,
        steps: copy.steps,
        directImpact: {
          inhaledPm25ReductionPct,
          inhaledPm25SavedUgDay: savedUg,
          indoorPm25AfterUgM3: afterSingle.indoorPm25UgM3,
          avoidedPm25GramsDay,
          avoidedCo2eKgDay,
          causalExplanation: copy.causalExplanation,
        },
        feasibilityTag: copy.feasibilityTag,
        costTier: tpl.costTier,
      },
      modifiers: mods,
      relevanceScore,
    };
  });

  // Sort deterministically by relevanceScore descending
  scored.sort(
    (a, b) =>
      b.relevanceScore - a.relevanceScore ||
      a.item.id.localeCompare(b.item.id),
  );

  // Take up to 4 top-ranked actions per category so every category has strong coverage
  const categories: RecommendationCategory[] = [
    'low_emission_routine',
    'indoor_air_hack',
    'sustainable_alternative',
  ];
  const selectedByCategory: ScoredCandidate[] = [];
  for (const cat of categories) {
    const catItems = scored.filter((s) => s.item.category === cat).slice(0, 4);
    selectedByCategory.push(...catItems);
  }

  selectedByCategory.sort(
    (a, b) =>
      b.relevanceScore - a.relevanceScore ||
      a.item.id.localeCompare(b.item.id),
  );

  return selectedByCategory;
}

export function generateCandidateActions(
  location: LocationContext,
  household: HouseholdProfile,
): RecommendationItem[] {
  const curve = computeHourlyDispersionCurve(location);
  const windows = deriveExposureWindows(curve);
  const baseline = computeExposureSnapshot(location, household, {}, curve);
  return buildScoredCandidates(location, household, curve, windows, baseline).map(
    (s) => s.item,
  );
}

export interface EvaluatedGuidance {
  hourlyCurve: HourlyDispersionPoint[];
  bestOutdoorWindow: string;
  peakRiskWindow: string;
  baseline: ExposureBaseline;
  afterSelection: ExposureAfterSelection;
  recommendations: RecommendationItem[];
  selectedActionIds: string[];
}

export function evaluateGuidance(
  location: LocationContext,
  household: HouseholdProfile,
  selectedActionIds?: string[],
): EvaluatedGuidance {
  const hourlyCurve = computeHourlyDispersionCurve(location);
  const windows = deriveExposureWindows(hourlyCurve);
  const baseline = computeExposureSnapshot(location, household, {}, hourlyCurve);
  const scored = buildScoredCandidates(
    location,
    household,
    hourlyCurve,
    windows,
    baseline,
  );

  const recommendations = scored.map((s) => s.item);
  const byId = new Map(scored.map((s) => [s.item.id, s]));

  // Default selection: top-ranked action in each of the 3 categories
  let activeIds: string[];
  if (selectedActionIds === undefined) {
    const categories: RecommendationCategory[] = [
      'low_emission_routine',
      'indoor_air_hack',
      'sustainable_alternative',
    ];
    activeIds = categories
      .map((cat) => recommendations.find((r) => r.category === cat)?.id)
      .filter((id): id is string => id !== undefined);
  } else {
    const seen = new Set<string>();
    activeIds = [];
    for (const id of selectedActionIds) {
      if (byId.has(id) && !seen.has(id)) {
        seen.add(id);
        activeIds.push(id);
      }
    }
  }

  if (activeIds.length === 0) {
    return {
      hourlyCurve,
      bestOutdoorWindow: windows.bestOutdoorWindow,
      peakRiskWindow: windows.peakRiskWindow,
      baseline,
      afterSelection: {
        inhaledPm25UgDay: baseline.inhaledPm25UgDay,
        indoorPm25UgM3: baseline.indoorPm25UgM3,
        inhaledReductionPct: 0,
        avoidedPm25GramsDay: 0,
        avoidedCo2eKgDay: 0,
      },
      recommendations,
      selectedActionIds: [],
    };
  }

  const activeModifiers = mergeModifiers(
    activeIds
      .map((id) => byId.get(id)?.modifiers)
      .filter((m): m is ExposureModifiers => m !== undefined),
  );

  const afterSnapshot = computeExposureSnapshot(
    location,
    household,
    activeModifiers,
    hourlyCurve,
  );

  const rawPct =
    baseline.inhaledPm25UgDay > 0
      ? ((baseline.inhaledPm25UgDay - afterSnapshot.inhaledPm25UgDay) /
          baseline.inhaledPm25UgDay) *
        100
      : 0;
  const inhaledReductionPct = round1(clamp(rawPct, 0, 94.9));

  const boundedInhaled =
    rawPct > 94.9
      ? round1(baseline.inhaledPm25UgDay * (1 - 94.9 / 100))
      : Math.min(baseline.inhaledPm25UgDay, afterSnapshot.inhaledPm25UgDay);

  const avoidedPm25GramsDay = clamp(
    round2(baseline.householdPm25GramsDay - afterSnapshot.householdPm25GramsDay),
    0,
    baseline.householdPm25GramsDay,
  );
  const avoidedCo2eKgDay = clamp(
    round2(baseline.householdCo2eKgDay - afterSnapshot.householdCo2eKgDay),
    0,
    baseline.householdCo2eKgDay,
  );

  return {
    hourlyCurve,
    bestOutdoorWindow: windows.bestOutdoorWindow,
    peakRiskWindow: windows.peakRiskWindow,
    baseline,
    afterSelection: {
      inhaledPm25UgDay: boundedInhaled,
      indoorPm25UgM3: Math.max(1, afterSnapshot.indoorPm25UgM3),
      inhaledReductionPct,
      avoidedPm25GramsDay,
      avoidedCo2eKgDay,
    },
    recommendations,
    selectedActionIds: activeIds,
  };
}
