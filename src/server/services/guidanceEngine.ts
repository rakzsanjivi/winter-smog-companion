import {
  computeCommunityImpact,
  getPlaybooksForLocation,
} from '../../shared/communityEngine.js';
import {
  aqiFromPm25,
  deriveExposureWindows,
  evaluateGuidance,
  type ExposureWindows,
} from '../../shared/exposureEngine.js';
import type {
  AssistantRequest,
  AssistantResponse,
  CommuteMode,
  CookingFuel,
  DominantSmogSource,
  ExposureAfterSelection,
  ExposureBaseline,
  GuidanceRequest,
  GuidanceResponse,
  HeatingFuel,
  HourlyDispersionPoint,
  HouseholdProfile,
  HousingType,
  InversionPattern,
  LocationContext,
  RecommendationItem,
  SituationBrief,
} from '../../shared/types.js';
import {
  enrichAssistantWithLlm,
  enrichGuidanceWithLlm,
  type LlmAdapterOptions,
} from './llmAdapter.js';

const LOCAL_MODEL_ID = 'clean-room-multi-factor-v1';

type AmbientSeverity =
  | 'clean'
  | 'moderate'
  | 'elevated'
  | 'high'
  | 'severe'
  | 'hazardous';

interface SynthesisContext {
  location: LocationContext;
  household: HouseholdProfile;
  effectiveAqi: number;
  severity: AmbientSeverity;
  windows: ExposureWindows;
  bestOutdoorWindow: string;
  peakRiskWindow: string;
  curve: HourlyDispersionPoint[];
  rushAvgPm25: number;
  offPeakAvgPm25: number;
  baseline: ExposureBaseline;
  afterSelection: ExposureAfterSelection;
  isCleanAmbient: boolean;
  isIndoorDominated: boolean;
  sanitizedNotes?: string;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function meanHours(
  curve: HourlyDispersionPoint[],
  hours: readonly number[],
): number {
  if (curve.length === 0 || hours.length === 0) return 0;
  let sum = 0;
  for (const h of hours) {
    sum += curve[((h % 24) + 24) % 24].outdoorPm25;
  }
  return round1(sum / hours.length);
}

function classifyAmbientSeverity(pm25: number): AmbientSeverity {
  if (pm25 <= 12) return 'clean';
  if (pm25 <= 35.4) return 'moderate';
  if (pm25 <= 55.4) return 'elevated';
  if (pm25 <= 150.4) return 'high';
  if (pm25 <= 250.4) return 'severe';
  return 'hazardous';
}

function sanitizeCustomNotes(notes?: string): string | undefined {
  if (!notes) return undefined;
  const cleaned = notes
    .replace(/[\u0000-\u001F\u007F<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
}

function describeSourcePhrase(source: DominantSmogSource): string {
  switch (source) {
    case 'traffic_nox':
      return 'roadway tailpipe NOx and secondary urban-canyon aerosols';
    case 'solid_fuel_wood_coal':
      return 'residential wood, coal, and kerosene heating smoke';
    case 'regional_haze_biomass':
      return 'regional biomass haze and open nocturnal smoke accumulation';
    case 'mixed_industrial':
      return 'mixed industrial plumes, heavy corridor diesel, and resuspended dust';
  }
}

function describeInversionMechanics(pattern: InversionPattern): string {
  switch (pattern) {
    case 'nocturnal_morning':
      return 'nocturnal radiation inversion traps cold stagnant air overnight through morning rush before afternoon sunlight lifts the mixing layer';
    case 'persistent_basin':
      return 'persistent cold-pool basin lid locks pollutants near valley floor level across multi-day episodes with narrow midday dispersion';
    case 'mild_stagnant':
      return 'calm urban street-canyon stagnation concentrates morning and evening commute peaks between buildings with moderate midday ventilation';
  }
}

function describeHousing(housing: HousingType): string {
  switch (housing) {
    case 'apartment_highrise':
      return 'upper-floor apartment';
    case 'older_leaky_house':
      return 'older draft-prone house';
    case 'modern_sealed_home':
      return 'modern sealed home';
    case 'ground_floor_roadside':
      return 'ground-floor roadside unit';
  }
}

function describeCooking(fuel: CookingFuel): string {
  switch (fuel) {
    case 'induction_electric':
      return 'electric induction cooking';
    case 'piped_gas':
      return 'piped gas burners';
    case 'lpg_cylinder':
      return 'LPG cylinder stove';
    case 'solid_biomass':
      return 'solid-biomass cookstove';
  }
}

function describeHeating(fuel: HeatingFuel): string {
  switch (fuel) {
    case 'electric_heat_pump':
      return 'electric heat pump';
    case 'piped_gas_central':
      return 'piped gas central heating';
    case 'wood_fireplace_stove':
      return 'wood fireplace/stove';
    case 'coal_kerosene_heater':
      return 'coal/kerosene heater';
    case 'unheated_drafty':
      return 'unheated draft-exposed rooms';
  }
}

function describeCommute(mode: CommuteMode, kmOneWay: number): string {
  if (mode === 'remote_wfh' || kmOneWay <= 0) {
    return 'remote work-from-home routine (0 km daily commute)';
  }
  const roundTrip = round1(kmOneWay * 2);
  switch (mode) {
    case 'car_solo':
      return `solo car commute (${roundTrip} km round-trip)`;
    case 'two_wheeler':
      return `open two-wheeler commute (${roundTrip} km round-trip, 1.45× roadside plume exposure)`;
    case 'diesel_bus':
      return `diesel bus corridor commute (${roundTrip} km round-trip)`;
    case 'electric_metro_rail':
      return `electric metro/rail commute (${roundTrip} km round-trip)`;
    case 'walking_cycling':
      return `active walking/cycling commute (${roundTrip} km round-trip at elevated breathing rate)`;
  }
}

function describeVulnerabilityTarget(hh: HouseholdProfile): string {
  const parts: string[] = [];
  if (hh.sensitivity === 'asthma_copd') parts.push('asthma/COPD airways');
  if (hh.sensitivity === 'cardiovascular_elderly')
    parts.push('cardiovascular-sensitive seniors');
  if (hh.sensitivity === 'pregnant') parts.push('pregnancy protection');
  if (hh.hasChildren && hh.sensitivity !== 'asthma_copd')
    parts.push('children');
  if (hh.hasElderly && hh.sensitivity !== 'cardiovascular_elderly')
    parts.push('elderly family members');

  if (parts.length === 0) {
    return `your ${hh.householdSize}-person household`;
  }
  return `${parts.join(' & ')} across your ${hh.householdSize}-person household`;
}

function hasUnventedIndoorCombustion(hh: HouseholdProfile): boolean {
  const dirtyHeat =
    hh.heatingFuel === 'wood_fireplace_stove' ||
    hh.heatingFuel === 'coal_kerosene_heater';
  const unventedCook =
    hh.cookingFuel !== 'induction_electric' &&
    (hh.kitchenExhaust === 'none' || hh.kitchenExhaust === 'window_only');
  return dirtyHeat || unventedCook;
}

function formatWindowSummary(
  location: LocationContext,
  windows: ExposureWindows,
): { bestOutdoorWindow: string; peakRiskWindow: string } {
  const isFlatOrZero =
    location.pm25 <= 2 ||
    windows.bestStartHour === windows.peakStartHour ||
    windows.peakAvgPm25 - windows.bestAvgPm25 < 0.5;

  if (location.pm25 <= 12) {
    if (isFlatOrZero) {
      return {
        bestOutdoorWindow: `All daytime hours (08:00–18:00, ~${Math.round(windows.bestAvgPm25)} µg/m³ avg — clean ambient air)`,
        peakRiskWindow: `No severe inversion peak today (~${Math.round(windows.peakAvgPm25)} µg/m³ outdoor ceiling; focus on indoor cooking/heating control)`,
      };
    }
    return {
      bestOutdoorWindow: windows.bestOutdoorWindow,
      peakRiskWindow: `Mildly elevated ceiling ${windows.peakRiskWindow} (still EPA Good ambient range)`,
    };
  }

  if (isFlatOrZero) {
    return {
      bestOutdoorWindow: `Midday mixing period (12:00–15:00, ~${Math.round(windows.bestAvgPm25)} µg/m³ avg)`,
      peakRiskWindow: `Persistent stagnation ceiling (07:00–10:00 & 19:00–22:00, ~${Math.round(windows.peakAvgPm25)} µg/m³ avg)`,
    };
  }

  return {
    bestOutdoorWindow: windows.bestOutdoorWindow,
    peakRiskWindow: windows.peakRiskWindow,
  };
}

function buildSituationBrief(ctx: SynthesisContext): SituationBrief {
  const {
    location,
    household,
    effectiveAqi,
    severity,
    bestOutdoorWindow,
    peakRiskWindow,
    baseline,
    afterSelection,
    isCleanAmbient,
    isIndoorDominated,
    sanitizedNotes,
  } = ctx;

  const pmRounded = round1(location.pm25);
  const place = `${location.city} (${location.neighborhood})`;

  let headline: string;
  if (isCleanAmbient && isIndoorDominated) {
    headline = `${location.city} outdoor air is clean (${pmRounded} µg/m³), but indoor sources raise home air to ${baseline.indoorPm25UgM3} µg/m³`;
  } else if (isCleanAmbient) {
    headline = `Clean winter baseline in ${location.city} (${pmRounded} µg/m³, AQI ${effectiveAqi}) — maintain low-emission habits`;
  } else if (severity === 'hazardous' || severity === 'severe') {
    headline = `${severity === 'hazardous' ? 'Hazardous' : 'Severe'} winter smog in ${location.city} (${pmRounded} µg/m³, AQI ${effectiveAqi}) — ${
      household.sensitivity !== 'none' || household.hasChildren || household.hasElderly
        ? 'prioritize clean-air shelter & respiratory shielding'
        : 'cut indoor infiltration & peak-hour exposure'
    }`;
  } else if (severity === 'high') {
    headline = `High winter PM2.5 in ${location.city} (${pmRounded} µg/m³, AQI ${effectiveAqi}) driven by ${describeSourcePhrase(location.dominantSource)}`;
  } else {
    headline = `${severity === 'elevated' ? 'Elevated' : 'Moderate'} winter PM2.5 in ${location.city} (${pmRounded} µg/m³, AQI ${effectiveAqi}) — target ${
      isIndoorDominated ? 'indoor combustion' : 'peak-hour exposure'
    } reductions`;
  }

  const meteorologySentence = isCleanAmbient
    ? `Outdoor air across ${place} sits in the EPA Good tier at ${pmRounded} µg/m³ PM2.5 (AQI ${effectiveAqi}, ${location.tempC}°C, ${location.humidityPct}% RH), so boundary-layer stagnation is not currently driving high outdoor smog.`
    : `Across ${place}, ambient PM2.5 averages ${pmRounded} µg/m³ (AQI ${effectiveAqi}) at ${location.tempC}°C and ${location.humidityPct}% RH; ${describeInversionMechanics(location.inversionPattern)}, concentrating ${describeSourcePhrase(location.dominantSource)}${
        location.humidityPct >= 75
          ? ' with high humidity swelling fine droplets overnight'
          : location.tempC <= 2
            ? ' while sub-freezing air steepens indoor stack suction'
            : ''
      }.`;

  const indoorSentence = isIndoorDominated
    ? `Inside your ${describeHousing(household.housingType)}, ${describeCooking(household.cookingFuel)} (exhaust: ${household.kitchenExhaust.replaceAll('_', ' ')}) and ${describeHeating(household.heatingFuel)} push indoor PM2.5 to ${baseline.indoorPm25UgM3} µg/m³ — exceeding outdoor levels.`
    : `Your ${describeHousing(household.housingType)} (${household.filtration === 'none' ? 'no mechanical filtration' : household.filtration.replaceAll('_', ' ')}) paired with ${describeCooking(household.cookingFuel)} and ${describeHeating(household.heatingFuel)} yields ${baseline.indoorPm25UgM3} µg/m³ indoor PM2.5 and ${baseline.inhaledPm25UgDay} µg/day inhaled dose for ${describeVulnerabilityTarget(household)}.`;

  const mobilityAndImpactSentence =
    afterSelection.inhaledReductionPct > 0 ||
    afterSelection.avoidedPm25GramsDay > 0 ||
    afterSelection.avoidedCo2eKgDay > 0
      ? `Factoring in your ${describeCommute(household.commuteMode, household.commuteKmOneWay)}, active steps lower inhaled dose to ${afterSelection.inhaledPm25UgDay} µg/day (-${afterSelection.inhaledReductionPct}%), trim indoor PM2.5 to ${afterSelection.indoorPm25UgM3} µg/m³, and avoid ${afterSelection.avoidedPm25GramsDay} g PM2.5/day and ${afterSelection.avoidedCo2eKgDay} kg CO2e/day.`
      : `Your baseline household footprint is ${baseline.householdPm25GramsDay} g PM2.5/day and ${baseline.householdCo2eKgDay} kg CO2e/day with ${describeCommute(household.commuteMode, household.commuteKmOneWay)}; select actions below to model cumulative clean-air gains.`;

  const notesSentence = sanitizedNotes
    ? ` Tailored note addressed: "${sanitizedNotes}".`
    : '';

  const diagnosis = `${meteorologySentence} ${indoorSentence} ${mobilityAndImpactSentence}${notesSentence}`;

  const primaryDrivers: string[] = [];
  primaryDrivers.push(
    isCleanAmbient
      ? `Low ambient PM2.5 (${pmRounded} µg/m³, AQI ${effectiveAqi}) in ${location.city} (${location.tempC}°C, ${location.humidityPct}% RH)`
      : `${describeSourcePhrase(location.dominantSource)} trapped by ${location.inversionPattern.replaceAll('_', ' ')} (${pmRounded} µg/m³, ${location.tempC}°C, ${location.humidityPct}% RH)`,
  );

  if (
    household.cookingFuel !== 'induction_electric' ||
    household.heatingFuel === 'wood_fireplace_stove' ||
    household.heatingFuel === 'coal_kerosene_heater'
  ) {
    primaryDrivers.push(
      `Indoor combustion load: ${describeCooking(household.cookingFuel)} (${household.kitchenExhaust.replaceAll('_', ' ')}) + ${describeHeating(household.heatingFuel)} -> ${baseline.indoorPm25UgM3} µg/m³ indoors`,
    );
  } else if (household.heatingFuel === 'unheated_drafty') {
    primaryDrivers.push(
      `Unheated draft-prone ${describeHousing(household.housingType)} envelope increases cold outdoor infiltration (${baseline.indoorPm25UgM3} µg/m³ indoor PM2.5)`,
    );
  }

  if (
    household.filtration === 'none' ||
    household.housingType === 'older_leaky_house' ||
    household.housingType === 'ground_floor_roadside'
  ) {
    primaryDrivers.push(
      `Building envelope & air cleaning: ${describeHousing(household.housingType)} with ${household.filtration === 'none' ? 'zero indoor particle filtration' : household.filtration.replaceAll('_', ' ')}`,
    );
  }

  if (household.commuteMode !== 'remote_wfh' && household.commuteKmOneWay > 0) {
    primaryDrivers.push(
      `Mobility exposure & emissions: ${describeCommute(household.commuteMode, household.commuteKmOneWay)} (${household.scheduleFlexibility.replaceAll('_', ' ')})`,
    );
  }

  if (
    household.hasChildren ||
    household.hasElderly ||
    household.sensitivity !== 'none'
  ) {
    const mult =
      household.sensitivity === 'asthma_copd' || household.hasChildren
        ? '1.15×'
        : '1.12×';
    primaryDrivers.push(
      `Household vulnerability weighting (${mult}): ${describeVulnerabilityTarget(household)}`,
    );
  }

  if (primaryDrivers.length < 3) {
    primaryDrivers.push(
      `Household baseline output: ${baseline.householdPm25GramsDay} g PM2.5/day and ${baseline.householdCo2eKgDay} kg CO2e/day (${household.budgetTier.replaceAll('_', ' ')} budget)`,
    );
  }

  return {
    headline,
    diagnosis,
    bestOutdoorWindow,
    peakRiskWindow,
    primaryDrivers: primaryDrivers.slice(0, 5),
  };
}

function formatImpactNumbers(item: RecommendationItem): {
  savedText: string;
  emissionsText: string;
} {
  const d = item.directImpact;
  const savedText =
    d.inhaledPm25SavedUgDay > 0
      ? `${d.inhaledPm25SavedUgDay} µg/day inhaled (-${d.inhaledPm25ReductionPct}%)`
      : `keeps inhaled load low at ${d.indoorPm25AfterUgM3} µg/m³ indoors`;
  const emissionsText =
    d.avoidedPm25GramsDay > 0 || d.avoidedCo2eKgDay > 0
      ? `avoids ${d.avoidedPm25GramsDay} g PM2.5/day and ${d.avoidedCo2eKgDay} kg CO2e/day`
      : `maintains low household combustion output`;
  return { savedText, emissionsText };
}

function enrichRecommendationItem(
  item: RecommendationItem,
  ctx: SynthesisContext,
): RecommendationItem {
  const {
    location,
    household,
    bestOutdoorWindow,
    peakRiskWindow,
    rushAvgPm25,
    offPeakAvgPm25,
    baseline,
    isCleanAmbient,
  } = ctx;
  const d = item.directImpact;
  const { savedText, emissionsText } = formatImpactNumbers(item);
  const place = `${location.neighborhood}, ${location.city}`;
  const housing = describeHousing(household.housingType);
  const vulnerable = describeVulnerabilityTarget(household);

  let title = item.title;
  let summary = item.summary;
  let timingOrTrigger = item.timingOrTrigger;
  let steps = [...item.steps];
  let causalExplanation = d.causalExplanation;

  switch (item.id) {
    case 'shift-errands-to-mixing-window': {
      title =
        isCleanAmbient && bestOutdoorWindow.startsWith('All daytime hours')
          ? 'Keep Outdoor Errands in Clean Daytime Hours (08:00–18:00)'
          : `Shift Outdoor Errands to ${bestOutdoorWindow.split(' (')[0]} Mixing Window`;
      summary = isCleanAmbient
        ? `Keep outdoor walks and errands in ${place} timed around ${bestOutdoorWindow}, avoiding busy arterial intersections even on clean ${round1(location.pm25)} µg/m³ days.`
        : `Consolidate walks, school-zone pickups, and errands in ${place} into ${bestOutdoorWindow}, when ${describeInversionMechanics(location.inversionPattern).split(',')[0]} loosens.`;
      timingOrTrigger = isCleanAmbient
        ? `Preferred daytime routine: ${bestOutdoorWindow} (avoid idling curbside corridors)`
        : `Go outdoors inside ${bestOutdoorWindow}; pause exertion during ${peakRiskWindow}`;
      steps = [
        `Schedule groceries, dog walks, and outdoor play for ${vulnerable} inside ${bestOutdoorWindow}.`,
        isCleanAmbient
          ? `Use quieter side streets away from tailpipe queues so clean ${round1(location.pm25)} µg/m³ background air stays clean at breathing height.`
          : `Avoid outdoor exertion during ${peakRiskWindow}, when ${describeSourcePhrase(location.dominantSource)} peaks near street level.`,
        `Carry prescribed rescue medication if ${vulnerable} experience chest tightness in ${location.tempC}°C winter air.`,
      ];
      causalExplanation = isCleanAmbient
        ? `Even when ${location.city} ambient air is clean (${round1(location.pm25)} µg/m³), timing errands into ${bestOutdoorWindow} avoids cold-start corridor pockets and ${savedText} for ${vulnerable}.`
        : `Shifting active breathing outdoors in ${place} from ${peakRiskWindow} (~${ctx.windows.peakAvgPm25} µg/m³) into ${bestOutdoorWindow} (~${ctx.windows.bestAvgPm25} µg/m³) cuts peak plume inhalation, saving ${savedText} for ${vulnerable}.`;
      break;
    }

    case 'offpeak-commute-shift': {
      const roundTripKm = round1(household.commuteKmOneWay * 2);
      summary = `Move your ${roundTripKm} km/day ${household.commuteMode.replaceAll('_', ' ')} commute in ${location.city} out of peak rush (${rushAvgPm25} µg/m³) into midday dispersion (${offPeakAvgPm25} µg/m³).`;
      timingOrTrigger = isCleanAmbient
        ? `Depart mid-morning (10:15–15:30) to skip stop-start rush emissions`
        : `Depart after 10:15 & return before 16:45 (skipping ${peakRiskWindow})`;
      steps = [
        `Use your ${household.scheduleFlexibility.replaceAll('_', ' ')} schedule to shift the ${household.commuteKmOneWay} km one-way trip out of peak ${rushAvgPm25} µg/m³ corridors.`,
        `Avoid bumper-to-bumper choke points where ${describeSourcePhrase(location.dominantSource)} concentrates inside lanes.`,
        `At ${location.humidityPct}% RH and ${location.tempC}°C, pre-plan off-peak departures whenever morning mist stalls dispersion.`,
      ];
      causalExplanation = `In ${location.city}, shifting a ${roundTripKm} km ${household.commuteMode.replaceAll('_', ' ')} commute from peak rush (${rushAvgPm25} µg/m³) to off-peak mixing (${offPeakAvgPm25} µg/m³) trims both dose (${savedText}) and tailpipe burn (${emissionsText}).`;
      break;
    }

    case 'halt-solid-fuel-during-peak': {
      const heaterLabel =
        household.heatingFuel === 'coal_kerosene_heater'
          ? 'coal/kerosene heater'
          : 'wood stove/fireplace';
      summary = `Pause ${heaterLabel} burning in your ${housing} during ${peakRiskWindow} so trapped soot does not accumulate indoors or across ${place}.`;
      timingOrTrigger = isCleanAmbient
        ? `Keep ${heaterLabel} unlit whenever indoor PM2.5 climbs above 15 µg/m³ or overnight`
        : `Zero-burn rule whenever ${location.city} PM2.5 >= 55 µg/m³ or during ${peakRiskWindow}`;
      steps = [
        `Extinguish the ${heaterLabel} before evening boundary cooling locks emissions over ${location.neighborhood}.`,
        `Close flue dampers tightly when unlit and use layered thermal clothing or zoned electric warmth instead.`,
        `Keep ${vulnerable} in an interior room free of smoke leakage from neighboring chimneys.`,
      ];
      causalExplanation = `Burning a ${heaterLabel} in ${location.city} (${location.tempC}°C winter load) drives indoor PM2.5 to ${baseline.indoorPm25UgM3} µg/m³; halting peak burns drops indoor air to ${d.indoorPm25AfterUgM3} µg/m³ (${savedText}) and ${emissionsText}.`;
      break;
    }

    case 'batch-cooking-thermal-shift': {
      const cookLabel = describeCooking(household.cookingFuel);
      summary = `Consolidate ${household.householdSize}-person hot meals on ${cookLabel} into one covered midday batch inside ${bestOutdoorWindow} instead of repeated evening frying.`;
      timingOrTrigger = `Cook main meals inside ${bestOutdoorWindow} with tight pot lids; brief covered reheat at night`;
      steps = [
        `Batch-cook staples during ${bestOutdoorWindow} on ${cookLabel} so burner minutes drop across the day.`,
        `Cover pots with snug lids and run ${household.kitchenExhaust === 'none' ? 'an outward window fan if safe' : household.kitchenExhaust.replaceAll('_', ' ')} throughout.`,
        `Swap evening high-heat pan frying for steamed or pressure-cooked dishes during stagnant ${location.city} nights.`,
      ];
      causalExplanation = `In a ${housing} with ${household.kitchenExhaust.replaceAll('_', ' ')} exhaust in ${location.city}, consolidating ${cookLabel} cuts indoor aerosol bursts from ${baseline.indoorPm25UgM3} µg/m³ to ${d.indoorPm25AfterUgM3} µg/m³, saving ${savedText} and ${emissionsText}.`;
      break;
    }

    case 'no-idle-errand-consolidation': {
      const roundTripKm = round1(household.commuteKmOneWay * 2);
      summary = `Chain ${location.neighborhood} errands onto warm-engine returns and kill the engine at any >15-second stop in ${location.tempC}°C winter air.`;
      timingOrTrigger = `Every ${household.commuteMode.replaceAll('_', ' ')} trip when ${location.city} stays <= 15°C`;
      steps = [
        `Switch off the engine at school gates, level crossings, and pickups exceeding 15 seconds.`,
        `Run short ${location.neighborhood} stops on the return leg of your ${roundTripKm} km warm-engine trip to avoid cold-start catalytic spikes.`,
        `Close outside-air vents (recirculate) before entering slow junctions in ${location.city}.`,
      ];
      causalExplanation = `Cold starts at ${location.tempC}°C in ${location.city} spike unburned soot and NOx in the first 3 km; chaining errands and cutting idle time on your ${household.commuteMode.replaceAll('_', ' ')} ${emissionsText} while reducing dose (${savedText}).`;
      break;
    }

    case 'n95-commute-mask-protocol': {
      const lowAmbient = location.pm25 < 55;
      summary = lowAmbient
        ? `Keep a fitted N95/FFP2 respirator ready for dense ${location.city} traffic corridors or unexpected winter smog spikes above 55 µg/m³ (currently ${round1(location.pm25)} µg/m³).`
        : `Wear a snug N95/KF94/FFP2 respirator across ${place} outdoor legs and ${household.commuteMode.replaceAll('_', ' ')} transit while PM2.5 sits at ${round1(location.pm25)} µg/m³.`;
      timingOrTrigger = lowAmbient
        ? `Use along congested arterial junctions or whenever ${location.city} PM2.5 climbs >= 55 µg/m³`
        : `Mandatory outdoors whenever ${location.city} PM2.5 >= 55 µg/m³ or during ${peakRiskWindow}`;
      steps = [
        household.hasChildren
          ? `Use child-sized KF94/N95 respirators with adjustable ear/head loops for children and pinch the nose clip firmly so glasses do not fog.`
          : `Mold the nose bridge tightly and check edge seal around cheeks so unfiltered ${location.city} air does not bypass the media.`,
        household.sensitivity === 'asthma_copd' ||
        household.sensitivity === 'cardiovascular_elderly'
          ? `Pick a low-breathing-resistance boat/cup N95 style (non-valved in shared spaces) and rest indoors if airflow feels restricted.`
          : `Store in a dry paper pouch between ${household.commuteMode.replaceAll('_', ' ')} trips and replace once straps slacken or dirt builds.`,
        `Avoid cloth or loose surgical masks — sub-2.5 µm ${describeSourcePhrase(location.dominantSource)} passes straight through edge gaps.`,
      ];
      causalExplanation = lowAmbient
        ? `Even at ${round1(location.pm25)} µg/m³ in ${location.city}, roadside corridors along a ${round1(household.commuteKmOneWay * 2)} km commute carry localized plumes; a sealed N95/FFP2 cuts corridor dose (${savedText}) for ${vulnerable}.`
        : `A sealed N95/FFP2 blocks >90% of fine ${describeSourcePhrase(location.dominantSource)} during ${location.city} outdoor transit (${round1(location.pm25)} µg/m³), saving ${savedText} for ${vulnerable}.`;
      break;
    }

    case 'inversion-window-seal-and-purge': {
      const unventedRisk = hasUnventedIndoorCombustion(household);
      summary = isCleanAmbient
        ? `Maintain tight draft-stoppers in your ${housing} ahead of cold nights while airing briefly during ${bestOutdoorWindow} clean hours (${round1(location.pm25)} µg/m³).`
        : `Seal exterior sashes and door gaps in your ${housing} before ${peakRiskWindow} drives ${describeSourcePhrase(location.dominantSource)} indoors.`;
      timingOrTrigger = unventedRisk
        ? `Seal during ${peakRiskWindow} ONLY when stoves/heaters are off; crack a leeward kitchen window whenever cooking/burning`
        : isCleanAmbient
          ? `Ventilate freely in ${bestOutdoorWindow}; close gaps overnight to preserve warmth`
          : `Seal 30 min before ${peakRiskWindow}; brief 10-min purge in ${bestOutdoorWindow} if indoor fumes accumulate`;
      steps = [
        `Close street-facing windows and press rolled towels or draft snakes along exterior doors of your ${housing}.`,
        unventedRisk
          ? `SAFETY RULE: Never airtight-seal rooms while running ${describeCooking(household.cookingFuel)} or ${describeHeating(household.heatingFuel)} — always crack a cross-draft window during active combustion to prevent CO/NO2 buildup.`
          : `Tape unused wall vents or leaky window-AC gaps so ${location.tempC}°C cold-stack suction cannot pull ${location.city} haze inside.`,
        location.humidityPct >= 75
          ? `Wipe cold window sills daily at ${location.humidityPct}% RH to prevent damp mold growth after sealing.`
          : `Purge briefly from the rear (non-roadside) side only during ${bestOutdoorWindow}.`,
      ];
      causalExplanation = `Slowing outdoor infiltration across your ${housing} in ${location.city} (${round1(location.pm25)} µg/m³, ${location.tempC}°C) lowers indoor PM2.5 from ${baseline.indoorPm25UgM3} to ${d.indoorPm25AfterUgM3} µg/m³, saving ${savedText}.`;
      break;
    }

    case 'bedroom-clean-zone-isolation': {
      summary = `Turn an interior/rear room of your ${housing} into a sealed 8-hour sleep sanctuary for ${vulnerable}, paired with damp-cloth dusting.`;
      timingOrTrigger = `Isolate bedroom 60 min before sleep; wet-wipe surfaces every morning`;
      steps = [
        `Select the bedroom farthest from ${location.neighborhood} traffic corridors and shut connecting doors at dusk.`,
        household.filtration !== 'none'
          ? `Run your ${household.filtration.replaceAll('_', ' ')} inside the closed bedroom 60 minutes before sleep so clean air concentrates overnight.`
          : `Hang heavy curtains or damp cotton drapes over bedroom window seams overnight without adding indoor flame or incense.`,
        `Wet-mop floors and damp-wipe sills rather than dry-sweeping so settled ${location.city} soot stays out of breathing height.`,
      ];
      causalExplanation = `Over 8 sleeping hours in ${location.city}, isolating the bedroom of your ${housing} cuts nocturnal infiltration and brings effective exposure down (${savedText}) for ${vulnerable}.`;
      break;
    }

    case 'cross-draft-cooking-isolation': {
      const cookLabel = describeCooking(household.cookingFuel);
      summary = `Contain ${cookLabel} fumes behind closed kitchen doors and maximize ${household.kitchenExhaust.replaceAll('_', ' ')} removal before aerosols spread through your ${housing}.`;
      timingOrTrigger = `Close kitchen doors before ignition and vent for 15 min after turning burners off`;
      steps = [
        `Close hallway/bedroom doors before lighting ${cookLabel} so cooking PM2.5 and NO2 do not reach ${vulnerable}.`,
        household.kitchenExhaust === 'ducted_hood'
          ? `Cook on rear burners directly under your ducted hood on medium-high speed.`
          : household.kitchenExhaust === 'recirculating_fan'
            ? `Run the recirculating fan with clean charcoal/grease filters AND crack a kitchen window slightly when outdoor air is below 90 µg/m³.`
            : `Point a portable fan outward at a single cracked kitchen window during cooking, then latch it tightly 15 minutes after finish.`,
        `Degrease range screens weekly so capture velocity stays strong during winter meal prep.`,
      ];
      causalExplanation = `Even on clean ${location.city} days, ${cookLabel} with ${household.kitchenExhaust.replaceAll('_', ' ')} exhaust drives indoor spikes (${baseline.indoorPm25UgM3} µg/m³); isolation lowers 24h indoor average to ${d.indoorPm25AfterUgM3} µg/m³ (${savedText}).`;
      break;
    }

    case 'diy-corsi-rosenthal-box-fan': {
      summary = `Assemble a 4-filter MERV-13 Corsi-Rosenthal box-fan cube to cut indoor PM2.5 in your ${housing} from ${baseline.indoorPm25UgM3} to ${d.indoorPm25AfterUgM3} µg/m³.`;
      timingOrTrigger = `Run continuously on low/medium indoors, moving into bedrooms overnight`;
      steps = [
        `Seal four 20×20 MERV-13 filters (airflow arrows inward) with a cardboard base and a standard box fan taped on top.`,
        `Tape a triangular cardboard corner shroud around the fan blades to stop air recirculation and boost CADR.`,
        `Run in the main living zone by day and wheel into the closed bedroom for ${vulnerable} at night.`,
      ];
      causalExplanation = `With no active purifier in a ${housing} in ${location.city} (${round1(location.pm25)} µg/m³ outdoor), a MERV-13 cube removes ~52% of indoor particles, dropping indoor PM2.5 from ${baseline.indoorPm25UgM3} to ${d.indoorPm25AfterUgM3} µg/m³ (${savedText}).`;
      break;
    }

    case 'diy-window-weatherstripping-kit': {
      summary = `Install EPDM foam weatherstripping and door sweeps across your ${housing} to block cold ${location.tempC}°C stack-effect smog drafts.`;
      timingOrTrigger = `One-time 45-minute installation before the next cold-air inversion`;
      steps = [
        `Clean window frames and press self-adhesive EPDM foam tape along leaky sashes and sliding tracks.`,
        `Fit rubber sweeps across exterior and stairwell doors of your ${housing}.`,
        `Add foam gaskets behind exterior-wall electrical outlets where cold ${location.city} air seeps through.`,
      ];
      causalExplanation = `At ${location.tempC}°C in ${location.city}, thermal stack suction pulls ${describeSourcePhrase(location.dominantSource)} through ${housing} gaps; weatherstripping lowers indoor PM2.5 to ${d.indoorPm25AfterUgM3} µg/m³ (${savedText}) and ${emissionsText}.`;
      break;
    }

    case 'hepa-bedroom-deployment': {
      summary = `Run a non-ionizing True-HEPA (H13) purifier sized for 4–5 ACH in your ${housing} to hold indoor air near ${d.indoorPm25AfterUgM3} µg/m³ during ${location.city} smog.`;
      timingOrTrigger = `Run 24/7 on medium/auto (keep any ionizer/ozone setting switched OFF)`;
      steps = [
        `Size CADR to room volume (>= 4 air changes/hour) and verify zero-ozone mechanical H13 filtration.`,
        `Leave 30 cm clearance around intake vents so air circulates across ${vulnerable}'s main breathing zone.`,
        `Vacuum the pre-filter every 14 days during heavy ${describeSourcePhrase(location.dominantSource)} episodes.`,
      ];
      causalExplanation = `Continuous H13 filtration in your ${location.city} ${housing} captures sub-micron combustion smoke before inhalation, reducing indoor PM2.5 from ${baseline.indoorPm25UgM3} to ${d.indoorPm25AfterUgM3} µg/m³ (${savedText}).`;
      break;
    }

    case 'carpool-transit-commute-swap': {
      const roundTripKm = round1(household.commuteKmOneWay * 2);
      summary = `Shift your ${roundTripKm} km/day ${household.commuteMode.replaceAll('_', ' ')} commute onto a neighborhood carpool pod or enclosed electric metro/rail along ${place}.`;
      timingOrTrigger = isCleanAmbient
        ? `Keep 2–3 days/week on shared/electric transit to lock in low emissions`
        : `Activate daily whenever ${location.city} AQI >= 150 or during winter weekdays`;
      steps = [
        `Pair with 2–3 neighbors commuting along ${location.neighborhood} to cut solo vehicle-km by 66–75%.`,
        household.commuteMode === 'two_wheeler'
          ? `Moving off an open two-wheeler (1.45× plume factor) into enclosed electric rail (0.65×) cuts corridor lung dose immediately.`
          : `Use enclosed electric metro/rail segments and keep short walk feeders inside ${bestOutdoorWindow} where possible.`,
        `Coordinate shared school/work pickup loops in a neighborhood hub to lock in reliable rotations.`,
      ];
      causalExplanation = `Taking ${roundTripKm} km/day of solo ${household.commuteMode.replaceAll('_', ' ')} travel off ${place} arteries ${emissionsText} and cuts commuter dose (${savedText}).`;
      break;
    }

    case 'low-emission-errand-walking-loop': {
      summary = `Replace short combustion trips and fragmented parcel vans in ${location.neighborhood} with one bundled delivery day and a midday walking/cycle loop inside ${bestOutdoorWindow}.`;
      timingOrTrigger = `Bundle weekly deliveries & run local errands strictly during ${bestOutdoorWindow}`;
      steps = [
        `Group household orders for ${household.householdSize} residents onto a single weekly delivery day to cut diesel van loops.`,
        `Walk or cycle sub-2 km errands only inside ${bestOutdoorWindow} along tree-lined or low-traffic backstreets.`,
        `Share bulk staple pickups with adjacent neighbors in ${location.neighborhood}.`,
      ];
      causalExplanation = `Cutting cold-start local errands and courier vans in ${place} ${emissionsText} while shifting brief walks into ${bestOutdoorWindow} (${savedText}).`;
      break;
    }

    case 'passive-thermal-zoning-and-draft-curtains': {
      const isUnheated = household.heatingFuel === 'unheated_drafty';
      const isCombustionHeat =
        household.heatingFuel === 'wood_fireplace_stove' ||
        household.heatingFuel === 'coal_kerosene_heater';

      summary = isUnheated
        ? `Capture afternoon solar warmth through sunlit windows, draw heavy thermal curtains at dusk, and zone off unused rooms in your unheated ${housing} to retain heat without burning fuel.`
        : `Use afternoon solar gain, heavy dusk curtains, and room zoning in your ${housing} to trim ${describeHeating(household.heatingFuel)} demand cleanly.`;
      timingOrTrigger = `Open sunny blinds 11:00–15:30; close heavy curtains & unused interior doors by 16:30`;
      steps = [
        `Open south/west curtains during midday sunshine (${location.tempC}°C outdoor ambient) to warm interior floors passively, then draw thick curtains at sunset.`,
        `Close doors to unused storage or spare rooms and block bottom door cracks with rolled fabric draft snakes so warmth concentrates around ${vulnerable}.`,
        isUnheated
          ? `Layer floor rugs, thermal socks, and fleece throws in the closed evening living/sleeping zone so cold drafts stay out without introducing combustion smoke.`
          : isCombustionHeat
            ? `Reduce evening stove/heater fuel load once living zones hold passive warmth, cutting indoor and neighborhood smoke.`
            : `Set the thermostat 1–2°C lower in unoccupied rooms while keeping the occupied sleeping zone comfortably warm.`,
      ];
      causalExplanation = isUnheated
        ? `In an unheated, draft-prone ${housing} in ${location.city} (${location.tempC}°C), heavy dusk curtains and room zoning cut cold-air particle infiltration into the sleeping zone, lowering indoor PM2.5 to ${d.indoorPm25AfterUgM3} µg/m³ (${savedText}).`
        : `Passive solar retention and thermal zoning cut ${describeHeating(household.heatingFuel)} demand in ${location.city} (${location.tempC}°C), so you ${emissionsText} while keeping indoor PM2.5 at ${d.indoorPm25AfterUgM3} µg/m³.`;
      break;
    }

    case 'community-carpool-and-no-burn-pact': {
      summary = `Join ${location.neighborhood} neighbors in a zero-burn leaf/waste mulching pact and shared weekly errand runs to keep block-level ${describeSourcePhrase(location.dominantSource)} down.`;
      timingOrTrigger = `Active all winter whenever stagnant air traps neighborhood plumes in ${location.city}`;
      steps = [
        `Compost or mulch dry leaves and yard trimmings instead of open burning (one yard fire equals dozens of car-days of PM2.5).`,
        `Pool one weekly bulk grocery/pharmacy run with two nearby households in ${location.neighborhood}.`,
        `Join or start a ${location.city} Community Hub to scale no-burn alerts across 50+ households.`,
      ];
      causalExplanation = `Eliminating open biomass/waste burning and redundant local drives across ${place} ${emissionsText} and curbs street-level smoke accumulation for ${vulnerable}.`;
      break;
    }

    case 'recirculate-cabin-and-transit-upgrade': {
      const roundTripKm = round1(household.commuteKmOneWay * 2);
      summary = `Fit an activated-carbon HEPA cabin filter (or N95-sealed transit blend) and shift two ${roundTripKm} km weekday runs onto electric rail in ${location.city}.`;
      timingOrTrigger = `Use closed-loop cabin recirculation at traffic bottlenecks; swap 2 days/week to rail`;
      steps = [
        `Replace worn paper cabin filters with an activated-carbon particulate element to capture both PM2.5 and ${location.dominantSource === 'traffic_nox' ? 'roadway NO2' : 'combustion aerosols'}.`,
        `Substitute two ${roundTripKm} km round-trip drives per week with electric metro/rail or express corridor shuttle.`,
        `Crack a rear window briefly on quiet side streets every 25 minutes so cabin CO2 does not climb.`,
      ];
      causalExplanation = `Blending cabin carbon-HEPA filtration with two weekly rail shifts in ${location.city} lowers commuter dose (${savedText}) and ${emissionsText}.`;
      break;
    }

    case 'induction-portable-cooktop-upgrade': {
      const cookLabel = describeCooking(household.cookingFuel);
      summary = `Replace daily ${cookLabel} flames in your ${housing} with a single-burner plug-in induction hob to eliminate indoor combustion PM2.5 and NO2.`;
      timingOrTrigger = `Use induction for all daily boiling, tea, and weeknight meals`;
      steps = [
        `Set a portable 1800–2000 W induction hob beside your existing stove using magnetic stainless or cast-iron cookware.`,
        `Reserve ${cookLabel} solely for rare specialty cooking with maximum ventilation.`,
        `Eliminates combustion moisture and fine particulates inside ${location.city} closed winter kitchens.`,
      ];
      causalExplanation = `Switching from ${cookLabel} to electric induction in your ${location.city} ${housing} (${household.kitchenExhaust.replaceAll('_', ' ')}) eliminates flame soot at the source, dropping indoor PM2.5 from ${baseline.indoorPm25UgM3} to ${d.indoorPm25AfterUgM3} µg/m³ (${savedText}; ${emissionsText}).`;
      break;
    }

    case 'clean-electric-heat-pump-transition': {
      const heatLabel = describeHeating(household.heatingFuel);
      summary = `Transition winter space heating in your ${housing} from ${heatLabel} to a high-efficiency electric heat pump (or zoned radiant electric heat) to end indoor/outdoor smoke.`;
      timingOrTrigger = `Primary clean heat source throughout ${location.city} winter cold spells (${location.tempC}°C)`;
      steps = [
        `Install a cold-climate inverter split heat pump in the main living room first (or use oil-filled electric radiators for small bedrooms).`,
        `Retire unvented coal/kerosene or open-hearth burning permanently to eliminate indoor CO, NO2, and soot.`,
        `Pair with window weatherstripping so ${location.city} haze stays outside while indoor comfort remains steady.`,
      ];
      causalExplanation = `Retiring ${heatLabel} in ${location.city} (${location.tempC}°C winter demand) removes both indoor and chimney soot, lowering indoor PM2.5 to ${d.indoorPm25AfterUgM3} µg/m³ (${savedText}) and ${emissionsText}.`;
      break;
    }

    default:
      break;
  }

  return {
    ...item,
    title,
    summary,
    timingOrTrigger,
    steps,
    directImpact: {
      ...d,
      causalExplanation,
    },
  };
}

function buildContext(request: GuidanceRequest): {
  ctx: SynthesisContext;
  recommendations: RecommendationItem[];
  selectedActionIds: string[];
} {
  const { location, household, selectedActionIds } = request;
  const evaluated = evaluateGuidance(location, household, selectedActionIds);
  const windows = deriveExposureWindows(evaluated.hourlyCurve);
  const { bestOutdoorWindow, peakRiskWindow } = formatWindowSummary(
    location,
    windows,
  );
  const effectiveAqi =
    Number.isFinite(location.aqi) && location.aqi >= 0
      ? Math.round(location.aqi)
      : aqiFromPm25(location.pm25);

  const severity = classifyAmbientSeverity(location.pm25);
  const isCleanAmbient = location.pm25 <= 12;
  const isIndoorDominated =
    evaluated.baseline.indoorPm25UgM3 > Math.max(location.pm25 * 1.08 + 2, 14);

  const ctx: SynthesisContext = {
    location,
    household,
    effectiveAqi,
    severity,
    windows,
    bestOutdoorWindow,
    peakRiskWindow,
    curve: evaluated.hourlyCurve,
    rushAvgPm25: meanHours(evaluated.hourlyCurve, [7, 8, 9, 17, 18, 19]),
    offPeakAvgPm25: meanHours(evaluated.hourlyCurve, [11, 12, 13, 14, 15]),
    baseline: evaluated.baseline,
    afterSelection: evaluated.afterSelection,
    isCleanAmbient,
    isIndoorDominated,
    sanitizedNotes: sanitizeCustomNotes(household.customNotes),
  };

  const enrichedRecommendations = evaluated.recommendations.map((item) =>
    enrichRecommendationItem(item, ctx),
  );

  return {
    ctx,
    recommendations: enrichedRecommendations,
    selectedActionIds: evaluated.selectedActionIds,
  };
}

export function synthesizeGuidance(request: GuidanceRequest): GuidanceResponse {
  const { ctx, recommendations, selectedActionIds } = buildContext(request);
  const situationBrief = buildSituationBrief(ctx);

  return {
    situationBrief,
    hourlyCurve: ctx.curve,
    baseline: ctx.baseline,
    afterSelection: ctx.afterSelection,
    recommendations,
    selectedActionIds,
    providerMeta: {
      engine: 'local-reasoning',
      model: LOCAL_MODEL_ID,
      generatedAt: new Date().toISOString(),
    },
  };
}

export async function synthesizeGuidanceWithOptionalLlm(
  request: GuidanceRequest,
  llmOptions: LlmAdapterOptions = {},
): Promise<GuidanceResponse> {
  const localGuidance = synthesizeGuidance(request);
  const enriched = await enrichGuidanceWithLlm(
    request,
    localGuidance,
    llmOptions,
  );

  if (!enriched.ok) {
    return localGuidance;
  }

  const causalOverrides = enriched.data.causalExplanations ?? {};
  const mergedRecommendations = localGuidance.recommendations.map((rec) => {
    const candidate = causalOverrides[rec.id];
    if (typeof candidate === 'string' && candidate.trim().length >= 15) {
      return {
        ...rec,
        directImpact: {
          ...rec.directImpact,
          causalExplanation: candidate.trim(),
        },
      };
    }
    return rec;
  });

  return {
    ...localGuidance,
    situationBrief: {
      ...localGuidance.situationBrief,
      headline: enriched.data.headline,
      diagnosis: enriched.data.diagnosis,
      primaryDrivers: enriched.data.primaryDrivers,
    },
    recommendations: mergedRecommendations,
    providerMeta: {
      engine: 'live-llm',
      model: enriched.model,
      generatedAt: new Date().toISOString(),
    },
  };
}

// --- Grounded Conversational Q&A ("Ask the Assistant") ---

type AssistantIntent =
  | 'commute'
  | 'cooking_heating'
  | 'indoor_air'
  | 'health_vulnerable'
  | 'outdoor_timing'
  | 'community_budget'
  | 'general_comparison';

const INTENT_KEYWORDS: Record<AssistantIntent, readonly string[]> = {
  commute: [
    'commute',
    'commutes',
    'commuting',
    'commuter',
    'commuters',
    'car',
    'cars',
    'carpool',
    'carpooling',
    'drive',
    'drives',
    'driver',
    'driving',
    'two-wheeler',
    'two-wheelers',
    'two wheeler',
    'two wheelers',
    'scooter',
    'scooters',
    'motorcycle',
    'motorcycles',
    'bike',
    'bikes',
    'biking',
    'bus',
    'buses',
    'metro',
    'rail',
    'train',
    'trains',
    'traffic',
    'wfh',
    'remote',
    'route',
    'routes',
    'routing',
    'mask',
    'masks',
    'masked',
    'masking',
    'n95',
    'n95s',
    'ffp2',
    'idle',
    'idles',
    'idling',
  ],
  cooking_heating: [
    'cook',
    'cooks',
    'cooked',
    'cooking',
    'cookstove',
    'cookstoves',
    'stove',
    'stoves',
    'stovetop',
    'gas',
    'lpg',
    'induction',
    'biomass',
    'exhaust',
    'hood',
    'hoods',
    'kitchen',
    'kitchens',
    'heat',
    'heats',
    'heated',
    'heater',
    'heaters',
    'heating',
    'wood',
    'woodstove',
    'woodstoves',
    'woodsmoke',
    'coal',
    'kerosene',
    'fireplace',
    'fireplaces',
    'furnace',
    'furnaces',
    'thermostat',
    'thermostats',
  ],
  indoor_air: [
    'indoor',
    'indoors',
    'inside',
    'home',
    'homes',
    'house',
    'houses',
    'household',
    'households',
    'apartment',
    'apartments',
    'room',
    'rooms',
    'bedroom',
    'bedrooms',
    'sleep',
    'sleeps',
    'sleeping',
    'hepa',
    'merv',
    'merv13',
    'corsi',
    'rosenthal',
    'box fan',
    'box fans',
    'purifier',
    'purifiers',
    'filter',
    'filters',
    'filtered',
    'filtering',
    'filtration',
    'window',
    'windows',
    'seal',
    'seals',
    'sealed',
    'sealing',
    'draft',
    'drafts',
    'drafty',
    'leaky',
    'leak',
    'leaks',
    'leaking',
    'dust',
    'dusty',
  ],
  health_vulnerable: [
    'child',
    'children',
    'kid',
    'kids',
    'school',
    'schools',
    'elderly',
    'elder',
    'elders',
    'senior',
    'seniors',
    'parent',
    'parents',
    'asthma',
    'asthmatic',
    'copd',
    'cardiac',
    'heart',
    'pregnant',
    'pregnancy',
    'inhaler',
    'inhalers',
    'breathe',
    'breathes',
    'breathing',
    'lung',
    'lungs',
    'health',
    'healthy',
    'safe',
    'safer',
    'safest',
    'safety',
    'safely',
  ],
  outdoor_timing: [
    'when',
    'time',
    'times',
    'timing',
    'window',
    'windows',
    'hour',
    'hours',
    'hourly',
    'outside',
    'outdoor',
    'outdoors',
    'walk',
    'walks',
    'walked',
    'walking',
    'jog',
    'jogs',
    'jogging',
    'run',
    'runs',
    'running',
    'exercise',
    'exercises',
    'exercising',
    'morning',
    'mornings',
    'afternoon',
    'afternoons',
    'evening',
    'evenings',
    'night',
    'nights',
    'tonight',
    'peak',
    'peaks',
    'inversion',
    'inversions',
    'fog',
    'foggy',
    'errand',
    'errands',
  ],
  community_budget: [
    'community',
    'communities',
    'neighbor',
    'neighbors',
    'neighborhood',
    'neighborhoods',
    'hub',
    'hubs',
    'rwa',
    'rwas',
    'collective',
    'share',
    'shares',
    'shared',
    'sharing',
    'budget',
    'budgets',
    'cost',
    'costs',
    'costly',
    'free',
    'zero cost',
    'zero-cost',
    'cheap',
    'cheaper',
    'cheapest',
    'afford',
    'affordable',
    'money',
    'price',
    'prices',
    'pricing',
  ],
  general_comparison: [
    'compare',
    'compares',
    'compared',
    'comparing',
    'comparison',
    'summary',
    'summaries',
    'summarize',
    'overall',
    'top',
    'best',
    'priority',
    'priorities',
    'prioritize',
    'impact',
    'impacts',
    'save',
    'saves',
    'saved',
    'saving',
    'savings',
    'avoid',
    'avoids',
    'avoided',
    'avoiding',
    'pollution',
    'pollutants',
    'pollute',
    'reduce',
    'reduces',
    'reduced',
    'reducing',
    'reduction',
    'reductions',
  ],
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const COMPILED_INTENT_KEYWORDS: Array<
  [AssistantIntent, Array<{ regex: RegExp; weight: number }>]
> = (
  Object.entries(INTENT_KEYWORDS) as Array<[AssistantIntent, readonly string[]]>
).map(([intent, keywords]) => [
  intent,
  keywords.map((kw) => ({
    regex: new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(kw)}(?:$|[^a-z0-9])`),
    weight: kw.includes(' ') ? 3 : 2,
  })),
]);

function scoreIntents(text: string): Array<{ intent: AssistantIntent; score: number }> {
  const lower = text.toLowerCase();
  const scores: Array<{ intent: AssistantIntent; score: number }> = [];

  for (const [intent, compiledKeywords] of COMPILED_INTENT_KEYWORDS) {
    let score = 0;
    for (const { regex, weight } of compiledKeywords) {
      if (regex.test(lower)) {
        score += weight;
      }
    }
    scores.push({ intent, score });
  }

  scores.sort((a, b) => b.score - a.score);
  return scores;
}

function isShortAnaphoricFollowUp(question: string): boolean {
  const words = question.trim().split(/\s+/);
  if (words.length <= 6) return true;
  return /^(what about|how about|and |why |does that|can we|is it)/i.test(
    question.trim(),
  );
}

function findNextBestUnselected(
  request: AssistantRequest,
  guidance: GuidanceResponse,
): {
  item: RecommendationItem;
  marginalSavedUg: number;
  marginalPct: number;
} | null {
  const activeSet = new Set(guidance.selectedActionIds);
  const unselected = guidance.recommendations.filter(
    (rec) => !activeSet.has(rec.id),
  );
  if (unselected.length === 0) return null;

  const topCandidate = unselected[0];
  const withNext = evaluateGuidance(request.location, request.household, [
    ...guidance.selectedActionIds,
    topCandidate.id,
  ]);
  const marginalSavedUg = Math.max(
    0,
    round1(
      guidance.afterSelection.inhaledPm25UgDay -
        withNext.afterSelection.inhaledPm25UgDay,
    ),
  );
  const marginalPct = Math.max(
    0,
    round1(
      withNext.afterSelection.inhaledReductionPct -
        guidance.afterSelection.inhaledReductionPct,
    ),
  );

  return { item: topCandidate, marginalSavedUg, marginalPct };
}

function composeIntentSegment(
  intent: AssistantIntent,
  request: AssistantRequest,
  guidance: GuidanceResponse,
  ctx: SynthesisContext,
): string {
  const { location, household } = request;
  const pmRounded = round1(location.pm25);
  const place = `${location.city} (${location.neighborhood})`;

  switch (intent) {
    case 'outdoor_timing': {
      if (ctx.isCleanAmbient) {
        return `In ${place}, outdoor PM2.5 is currently clean at ${pmRounded} µg/m³ (AQI ${ctx.effectiveAqi}), so ${ctx.bestOutdoorWindow} offers comfortable outdoor conditions without severe inversion trapping (${ctx.peakRiskWindow}).`;
      }
      return `In ${place} (${pmRounded} µg/m³, AQI ${ctx.effectiveAqi}), the lowest outdoor concentration falls inside ${ctx.bestOutdoorWindow} (~${ctx.windows.bestAvgPm25} µg/m³), whereas ${ctx.peakRiskWindow} (~${ctx.windows.peakAvgPm25} µg/m³) traps ${describeSourcePhrase(location.dominantSource)}. Moving outdoor trips into the dispersion window keeps midday exposure well below peak rush (${ctx.rushAvgPm25} µg/m³).`;
    }

    case 'commute': {
      if (household.commuteMode === 'remote_wfh' || household.commuteKmOneWay <= 0) {
        return `Because your household works remotely (0 km daily commute), tailpipe commute emissions are already zero; focus your mobility cuts on bundling local errands in ${place} inside ${ctx.bestOutdoorWindow} (baseline household output is ${guidance.baseline.householdPm25GramsDay} g PM2.5/day).`;
      }
      const roundTrip = round1(household.commuteKmOneWay * 2);
      return `Your ${roundTrip} km/day ${household.commuteMode.replaceAll('_', ' ')} commute in ${location.city} crosses ${ctx.rushAvgPm25} µg/m³ peak rush corridors versus ${ctx.offPeakAvgPm25} µg/m³ off-peak. ${
        household.scheduleFlexibility === 'fixed_peak'
          ? 'With a fixed peak schedule, prioritize carpool/electric rail swaps, closed cabin recirculation, or a sealed N95/FFP2 respirator.'
          : `Shifting trips off-peak or swapping to shared/electric rail directly lowers both commuter dose and daily tailpipe output.`
      }`;
    }

    case 'cooking_heating': {
      return `Your ${describeCooking(household.cookingFuel)} (exhaust: ${household.kitchenExhaust.replaceAll('_', ' ')}) and ${describeHeating(household.heatingFuel)} bring indoor PM2.5 in ${location.city} to ${guidance.baseline.indoorPm25UgM3} µg/m³ (vs ${pmRounded} µg/m³ outdoors). Batch-cooking with tight lids, isolating the kitchen door, and ${
        household.heatingFuel === 'wood_fireplace_stove' ||
        household.heatingFuel === 'coal_kerosene_heater'
          ? 'pausing peak solid-fuel burns'
          : household.heatingFuel === 'unheated_drafty'
            ? 'blocking cold drafts with heavy dusk curtains (zero combustion heat)'
            : 'trimming heating demand via passive solar curtains'
      } drops indoor PM2.5 to ${guidance.afterSelection.indoorPm25UgM3} µg/m³ with your active plan.`;
    }

    case 'indoor_air': {
      const filtText =
        household.filtration === 'none'
          ? 'no active mechanical filtration yet'
          : `${household.filtration.replaceAll('_', ' ')} filtration`;
      return `Inside your ${describeHousing(household.housingType)} in ${location.city} (${filtText}), baseline indoor PM2.5 is ${guidance.baseline.indoorPm25UgM3} µg/m³ and active steps bring it down to ${guidance.afterSelection.indoorPm25UgM3} µg/m³. Sealing door/window drafts before ${ctx.peakRiskWindow}${
        household.filtration === 'none'
          ? household.budgetTier === 'zero_cost'
            ? ', isolating an interior sleeping bedroom, and damp-wiping settled soot deliver zero-cost protection.'
            : ', plus running a DIY MERV-13 Corsi-Rosenthal box fan or H13 HEPA unit in the closed bedroom overnight cuts indoor particulates sharply.'
          : ' and concentrating your purifier inside the closed bedroom 1 hour before sleep maximizes 8-hour overnight recovery.'
      }`;
    }

    case 'health_vulnerable': {
      const target = describeVulnerabilityTarget(household);
      const hasVulnerability =
        household.sensitivity !== 'none' ||
        household.hasChildren ||
        household.hasElderly;
      const exposureClause = hasVulnerability
        ? `respiratory sensitivity raises effective daily dose to ${guidance.baseline.inhaledPm25UgDay} µg/day baseline`
        : `baseline respiratory exposure is ${guidance.baseline.inhaledPm25UgDay} µg/day`;
      const medicalClause =
        household.sensitivity !== 'none'
          ? 'keep prescribed inhalers or medical action plans accessible'
          : 'avoid heavy exertion outdoors';
      return `For ${target} in ${place} (${pmRounded} µg/m³ PM2.5, AQI ${ctx.effectiveAqi}), ${exposureClause} (${guidance.afterSelection.inhaledPm25UgDay} µg/day after your ${guidance.selectedActionIds.length} active actions, -${guidance.afterSelection.inhaledReductionPct}%). Keep high-exertion outdoor trips inside ${ctx.bestOutdoorWindow}, maintain an isolated clean-air bedroom overnight, and ${medicalClause} during ${ctx.peakRiskWindow}.`;
    }

    case 'community_budget': {
      const rankedPlaybooks = getPlaybooksForLocation(location).slice(0, 3);
      const topIds = rankedPlaybooks.map((p) => p.id);
      const impact50 = computeCommunityImpact(location, 50, topIds);
      const zeroCostItems = guidance.recommendations
        .filter((r) => r.costTier === 'zero_cost')
        .slice(0, 3)
        .map((r) => r.title);
      return `Your household budget tier is ${household.budgetTier.replaceAll('_', ' ')} — top zero-cost actions available right now include ${zeroCostItems.join('; ')}. At the neighborhood scale in ${place}, 50 households coordinating ${rankedPlaybooks[0]?.title ?? 'clean-air playbooks'} prevent ${impact50.monthlyPm25AvoidedKg} kg PM2.5/month (${impact50.monthlyCo2eAvoidedTonnes} tonnes CO2e/month), trim corridor exposure by ~${impact50.estimatedCorridorPm25DropPct}%, and help shield ~${impact50.vulnerableResidentsProtectedEstimate} vulnerable residents.`;
    }

    case 'general_comparison': {
      return `In ${place} (${pmRounded} µg/m³, AQI ${ctx.effectiveAqi}), your baseline is ${guidance.baseline.inhaledPm25UgDay} µg/day inhaled (${guidance.baseline.indoorPm25UgM3} µg/m³ indoors; ${guidance.baseline.householdPm25GramsDay} g PM2.5/day emitted). Your ${guidance.selectedActionIds.length} active actions lower inhaled dose to ${guidance.afterSelection.inhaledPm25UgDay} µg/day (-${guidance.afterSelection.inhaledReductionPct}%), bring indoor PM2.5 to ${guidance.afterSelection.indoorPm25UgM3} µg/m³, and avoid ${guidance.afterSelection.avoidedPm25GramsDay} g PM2.5/day and ${guidance.afterSelection.avoidedCo2eKgDay} kg CO2e/day.`;
    }
  }
}

function buildFollowUpSuggestions(
  primaryIntent: AssistantIntent,
  request: AssistantRequest,
): string[] {
  const { location, household } = request;
  const suggestions: string[] = [];

  if (primaryIntent !== 'outdoor_timing') {
    suggestions.push(
      `What is the safest outdoor window in ${location.city} today?`,
    );
  }
  if (
    primaryIntent !== 'cooking_heating' &&
    (household.cookingFuel !== 'induction_electric' ||
      household.heatingFuel === 'wood_fireplace_stove' ||
      household.heatingFuel === 'coal_kerosene_heater')
  ) {
    suggestions.push(
      `How much does ${describeCooking(household.cookingFuel)} affect my indoor PM2.5?`,
    );
  }
  if (
    primaryIntent !== 'indoor_air' &&
    household.filtration === 'none'
  ) {
    suggestions.push(
      household.budgetTier === 'zero_cost'
        ? `How do I cut indoor PM2.5 in my ${describeHousing(household.housingType)} at zero cost?`
        : `Should I build a Corsi-Rosenthal box fan for ${location.city} smog?`,
    );
  }
  if (
    primaryIntent !== 'commute' &&
    household.commuteMode !== 'remote_wfh' &&
    household.commuteKmOneWay > 0
  ) {
    suggestions.push(
      `How can I cut exposure on my ${household.commuteKmOneWay} km ${household.commuteMode.replaceAll('_', ' ')} commute?`,
    );
  }
  if (primaryIntent !== 'community_budget') {
    suggestions.push(
      `What happens if 50 households in ${location.neighborhood} act together?`,
    );
  }

  const fallbackPool = [
    `Which unselected action gives the biggest extra drop in ${location.city}?`,
    `How does ${describeVulnerabilityTarget(household)} protection change overnight?`,
    `Compare my baseline vs active plan savings in ${location.city}.`,
  ];

  for (const item of fallbackPool) {
    if (suggestions.length >= 3) break;
    if (!suggestions.includes(item)) suggestions.push(item);
  }

  return suggestions.slice(0, 3);
}

export function generateAssistantReply(
  request: AssistantRequest,
): AssistantResponse {
  const guidanceRequest: GuidanceRequest = {
    location: request.location,
    household: request.household,
    selectedActionIds: request.activeActionIds,
  };
  const { ctx, recommendations, selectedActionIds } =
    buildContext(guidanceRequest);
  const guidance: GuidanceResponse = {
    situationBrief: buildSituationBrief(ctx),
    hourlyCurve: ctx.curve,
    baseline: ctx.baseline,
    afterSelection: ctx.afterSelection,
    recommendations,
    selectedActionIds,
    providerMeta: {
      engine: 'local-reasoning',
      model: LOCAL_MODEL_ID,
      generatedAt: new Date().toISOString(),
    },
  };

  let combinedQuery = request.question;
  const currentQuestionScores = scoreIntents(request.question);
  if (
    currentQuestionScores[0].score === 0 &&
    isShortAnaphoricFollowUp(request.question) &&
    request.history &&
    request.history.length > 0
  ) {
    const reversedHistory = [...request.history].reverse();
    const lastTopicUserMsg =
      reversedHistory.find(
        (m) => m.role === 'user' && scoreIntents(m.content)[0].score > 0,
      ) ?? reversedHistory.find((m) => m.role === 'user');
    if (lastTopicUserMsg) {
      combinedQuery = `${lastTopicUserMsg.content} ${request.question}`;
    }
  }

  const rankedIntents = scoreIntents(combinedQuery);
  const primaryIntent: AssistantIntent =
    rankedIntents[0].score > 0 ? rankedIntents[0].intent : 'general_comparison';
  const secondaryIntent: AssistantIntent | undefined =
    rankedIntents[1] &&
    rankedIntents[1].score >= 2 &&
    rankedIntents[1].intent !== primaryIntent
      ? rankedIntents[1].intent
      : undefined;

  const primaryParagraph = composeIntentSegment(
    primaryIntent,
    request,
    guidance,
    ctx,
  );
  const secondaryParagraph = secondaryIntent
    ? composeIntentSegment(secondaryIntent, request, guidance, ctx)
    : undefined;

  const nextBest = findNextBestUnselected(request, guidance);
  const nextStepNote = nextBest
    ? `Highest-leverage next action within your ${request.household.budgetTier.replaceAll('_', ' ')} budget: "${nextBest.item.title}" (${nextBest.marginalSavedUg > 0 ? `saves an extra ${nextBest.marginalSavedUg} µg/day, +${nextBest.marginalPct}% reduction` : `brings indoor PM2.5 to ${nextBest.item.directImpact.indoorPm25AfterUgM3} µg/m³`}).`
    : `All top-ranked actions across every category for your ${request.household.budgetTier.replaceAll('_', ' ')} budget are already active.`;

  const answer = [primaryParagraph, secondaryParagraph, nextStepNote]
    .filter((part): part is string => Boolean(part))
    .join(' ');

  let impactHighlight: AssistantResponse['impactHighlight'];
  if (primaryIntent === 'community_budget') {
    const topIds = getPlaybooksForLocation(request.location)
      .slice(0, 3)
      .map((p) => p.id);
    const impact50 = computeCommunityImpact(request.location, 50, topIds);
    impactHighlight = {
      metric: '50-Household Neighborhood Impact',
      delta: `${impact50.monthlyPm25AvoidedKg} kg PM2.5/mo · -${impact50.estimatedCorridorPm25DropPct}% corridor`,
      explanation: `Coordinating ${topIds.length} matched playbooks in ${request.location.neighborhood} protects ~${impact50.vulnerableResidentsProtectedEstimate} vulnerable residents.`,
    };
  } else if (
    primaryIntent === 'indoor_air' ||
    primaryIntent === 'cooking_heating'
  ) {
    const indoorDelta = round1(
      guidance.baseline.indoorPm25UgM3 -
        guidance.afterSelection.indoorPm25UgM3,
    );
    impactHighlight = {
      metric: 'Indoor PM2.5 Concentration',
      delta:
        indoorDelta > 0
          ? `-${indoorDelta} µg/m³ (${guidance.baseline.indoorPm25UgM3} -> ${guidance.afterSelection.indoorPm25UgM3} µg/m³)`
          : `${guidance.afterSelection.indoorPm25UgM3} µg/m³ indoor average`,
      explanation: `Calculated for your ${describeHousing(request.household.housingType)} in ${request.location.city} with ${guidance.selectedActionIds.length} active action(s).`,
    };
  } else {
    impactHighlight = {
      metric: 'Daily Inhaled Dose & Avoided Emissions',
      delta: `-${guidance.afterSelection.inhaledReductionPct}% inhaled · -${guidance.afterSelection.avoidedPm25GramsDay} g PM2.5/day`,
      explanation: `Inhaled PM2.5 shifts from ${guidance.baseline.inhaledPm25UgDay} to ${guidance.afterSelection.inhaledPm25UgDay} µg/day while avoiding ${guidance.afterSelection.avoidedCo2eKgDay} kg CO2e/day in ${request.location.city}.`,
    };
  }

  return {
    answer,
    impactHighlight,
    followUpSuggestions: buildFollowUpSuggestions(
      primaryIntent,
      request,
    ),
    providerMeta: {
      engine: 'local-reasoning',
      model: LOCAL_MODEL_ID,
      generatedAt: new Date().toISOString(),
    },
  };
}

export async function generateAssistantReplyWithOptionalLlm(
  request: AssistantRequest,
  llmOptions: LlmAdapterOptions = {},
): Promise<AssistantResponse> {
  const localReply = generateAssistantReply(request);
  const guidance = synthesizeGuidance({
    location: request.location,
    household: request.household,
    selectedActionIds: request.activeActionIds,
  });

  const enriched = await enrichAssistantWithLlm(
    request,
    guidance,
    localReply,
    llmOptions,
  );

  if (!enriched.ok) {
    return localReply;
  }

  return {
    answer: enriched.data.answer,
    impactHighlight: enriched.data.impactHighlight ?? localReply.impactHighlight,
    followUpSuggestions: enriched.data.followUpSuggestions,
    providerMeta: {
      engine: 'live-llm',
      model: enriched.model,
      generatedAt: new Date().toISOString(),
    },
  };
}
