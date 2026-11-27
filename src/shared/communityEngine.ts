import { aqiFromPm25 } from './exposureEngine.js';
import { ShareablePlanPayloadSchema } from './schemas.js';
import type {
  CommunityHub,
  CommunityImpactSummary,
  CommunityPlaybook,
  DominantSmogSource,
  InversionPattern,
  LocationContext,
  RankedCommunityPlaybook,
  ShareablePlanPayload,
} from './types.js';

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export const COMMUNITY_PLAYBOOKS: readonly CommunityPlaybook[] = [
  {
    id: 'school-gate-no-idling',
    title: 'School-Gate No-Idling & Staggered Walking Bus',
    summary:
      'Establish a 200 m zero-idling perimeter outside neighborhood schools and rotate parent-led walking-bus pods during midday dispersion or supervised drop-offs.',
    targetSources: ['traffic_nox', 'mixed_industrial'],
    targetInversions: ['nocturnal_morning', 'mild_stagnant'],
    pm25GramsPerHouseholdDay: 4.8,
    co2eKgPerHouseholdDay: 2.6,
    corridorExposureDropPct: 8.5,
    implementationNotes:
      'Enforce engine-off waiting zones between 07:30–09:00 and stagger pickup curb lanes so children are not standing beside cold-idling tailpipes.',
    tags: ['school-corridor', 'traffic', 'zero-cost', 'children'],
    difficulty: 'quick_start',
  },
  {
    id: 'inversion-alert-carpool-pod',
    title: 'Inversion-Alert Commuter Carpool & Transit Pods',
    summary:
      'Pair 3–4 neighbors along shared arterial corridors to consolidate solo winter drives or shift onto electric rail during AQI >= 150 advisories.',
    targetSources: ['traffic_nox', 'mixed_industrial'],
    targetInversions: ['nocturnal_morning', 'persistent_basin', 'mild_stagnant'],
    pm25GramsPerHouseholdDay: 6.2,
    co2eKgPerHouseholdDay: 4.4,
    corridorExposureDropPct: 9.0,
    implementationNotes:
      'Trigger pod departure alerts whenever evening inversion forecasts cross PM2.5 75 µg/m³ so solo cold-start cars stay parked.',
    tags: ['commute', 'carpool', 'transit', 'zero-cost'],
    difficulty: 'quick_start',
  },
  {
    id: 'low-emission-delivery-window',
    title: 'Consolidated Block Delivery & Curbside No-Idle Pact',
    summary:
      'Coordinate neighborhood parcel drop-offs into single afternoon delivery windows and eliminate diesel van double-parking in street canyons.',
    targetSources: ['traffic_nox'],
    targetInversions: ['persistent_basin', 'mild_stagnant'],
    pm25GramsPerHouseholdDay: 3.5,
    co2eKgPerHouseholdDay: 1.9,
    corridorExposureDropPct: 5.5,
    implementationNotes:
      'Designate one building lobby locker or block concierge drop-off window between 13:00–16:00 to avoid repeated morning rush van loops.',
    tags: ['freight', 'curbside', 'urban-canyon'],
    difficulty: 'coordinated',
  },
  {
    id: 'clean-burn-alert-pledge',
    title: 'No-Burn Inversion Alert Pledge & Heat-Share Check-Ins',
    summary:
      'Pledge zero recreational or backup wood/coal stove burning during valley inversion alerts while pairing vulnerable neighbors with warm electric-heated check-ins.',
    targetSources: ['solid_fuel_wood_coal'],
    targetInversions: ['persistent_basin', 'nocturnal_morning'],
    pm25GramsPerHouseholdDay: 28.5,
    co2eKgPerHouseholdDay: 5.2,
    corridorExposureDropPct: 14.0,
    implementationNotes:
      'Broadcast SMS/WhatsApp red-alert burn pauses before 17:00 so cold-pool basins do not trap evening hearth smoke overnight.',
    tags: ['wood-smoke', 'no-burn-alert', 'seniors', 'zero-cost'],
    difficulty: 'quick_start',
  },
  {
    id: 'dry-seasoned-fuel-coop',
    title: 'Dry-Fuel Moisture Audit & Chimney Sweep Co-op',
    summary:
      'Pool neighborhood firewood moisture testing (<20% moisture) and group chimney/flue cleanings for homes without immediate electric heating access.',
    targetSources: ['solid_fuel_wood_coal'],
    targetInversions: ['persistent_basin', 'mild_stagnant'],
    pm25GramsPerHouseholdDay: 14.0,
    co2eKgPerHouseholdDay: 2.1,
    corridorExposureDropPct: 7.5,
    implementationNotes:
      'Wet wood produces 2–3× more fine soot; group moisture meter loans and preseason flue sweeps cut smoldering chimney plumes.',
    tags: ['solid-fuel', 'stove-efficiency', 'maintenance'],
    difficulty: 'coordinated',
  },
  {
    id: 'heat-pump-bulk-weatherization',
    title: 'Block Weatherization & Electric Heat-Pump Bulk Buy',
    summary:
      'Organize joint contractor discounts for perimeter air-sealing, attic insulation, and cold-climate electric heat-pump conversions across 20+ homes.',
    targetSources: ['solid_fuel_wood_coal', 'mixed_industrial'],
    targetInversions: ['persistent_basin', 'mild_stagnant'],
    pm25GramsPerHouseholdDay: 19.5,
    co2eKgPerHouseholdDay: 6.4,
    corridorExposureDropPct: 10.5,
    implementationNotes:
      'Pair door-sweep/window-gasket kits for renters with municipal rebates on split heat pumps to retire wood and coal stoves permanently.',
    tags: ['weatherization', 'clean-heat', 'bulk-buy'],
    difficulty: 'infrastructure',
  },
  {
    id: 'neighborhood-clean-air-shelter',
    title: 'Shared Clean-Air Shelter Rooms for Children & Seniors',
    summary:
      'Equip community libraries, RWA halls, or school rooms with high-CADR HEPA scrubbers for daytime refuge during severe smog spikes.',
    targetSources: ['regional_haze_biomass', 'mixed_industrial'],
    targetInversions: ['nocturnal_morning', 'persistent_basin'],
    pm25GramsPerHouseholdDay: 2.4,
    co2eKgPerHouseholdDay: 0.8,
    corridorExposureDropPct: 6.5,
    implementationNotes:
      'Maintain positive-pressure filtered rooms open 08:00–18:00 whenever ambient PM2.5 exceeds 150 µg/m³ for asthma and cardiac residents.',
    tags: ['clean-air-room', 'vulnerable-groups', 'shelter'],
    difficulty: 'coordinated',
  },
  {
    id: 'zero-leaf-waste-burn-watch',
    title: 'Zero Leaf & Waste-Burning Watch + Mulching Crew',
    summary:
      'Replace evening garden-leaf, trash, and security-guard bonfire burning with neighborhood leaf-mulching bins and shared electric warmers.',
    targetSources: ['regional_haze_biomass'],
    targetInversions: ['nocturnal_morning', 'mild_stagnant'],
    pm25GramsPerHouseholdDay: 22.0,
    co2eKgPerHouseholdDay: 3.8,
    corridorExposureDropPct: 12.5,
    implementationNotes:
      'Run evening 19:00–07:00 community patrols and supply night-shift guards with thermoses and electric heaters to eliminate open fires.',
    tags: ['zero-burning', 'biomass', 'rwa', 'zero-cost'],
    difficulty: 'quick_start',
  },
  {
    id: 'clean-cookstove-induction-circle',
    title: 'Clean-Cooking Transition & Induction/LPG Circle',
    summary:
      'Pool bulk purchasing or community micro-loans for portable induction hobs and clean LPG refills to replace smoky solid-biomass stoves.',
    targetSources: ['regional_haze_biomass', 'solid_fuel_wood_coal'],
    targetInversions: ['nocturnal_morning', 'persistent_basin'],
    pm25GramsPerHouseholdDay: 16.8,
    co2eKgPerHouseholdDay: 3.4,
    corridorExposureDropPct: 9.5,
    implementationNotes:
      'Prioritize ground-floor and multi-family kitchens lacking ducted chimneys so indoor and street-level plumes fall together.',
    tags: ['clean-cooking', 'induction', 'lpg', 'indoor-outdoor'],
    difficulty: 'coordinated',
  },
  {
    id: 'corridor-transit-ev-shuttle',
    title: 'Industrial Corridor Shared Shuttle & Two-Wheeler Shift',
    summary:
      'Coordinate neighborhood feeder shuttles along industrial/arterial corridors so exposed two-wheeler riders move into enclosed electric or low-emission transit.',
    targetSources: ['mixed_industrial', 'traffic_nox'],
    targetInversions: ['nocturnal_morning', 'persistent_basin'],
    pm25GramsPerHouseholdDay: 7.8,
    co2eKgPerHouseholdDay: 4.9,
    corridorExposureDropPct: 9.5,
    implementationNotes:
      'Schedule morning and evening corridor loops timed outside peak inversion windows where possible.',
    tags: ['corridor', 'shuttle', 'commute', 'two-wheeler'],
    difficulty: 'coordinated',
  },
  {
    id: 'dust-suppression-civic-watch',
    title: 'Road-Dust Wet Sweeping & Construction Cover Watch',
    summary:
      'Coordinate municipal wet-sweeping requests, construction tarp enforcement, and vegetated verge stabilization on dusty neighborhood corridors.',
    targetSources: ['mixed_industrial', 'regional_haze_biomass'],
    targetInversions: ['nocturnal_morning', 'mild_stagnant'],
    pm25GramsPerHouseholdDay: 11.5,
    co2eKgPerHouseholdDay: 1.2,
    corridorExposureDropPct: 10.0,
    implementationNotes:
      'Schedule damp sweeping between 12:00–15:00 and report uncovered sand/rubble stockpiles before evening wind drops.',
    tags: ['road-dust', 'enforcement', 'civic-watch'],
    difficulty: 'quick_start',
  },
  {
    id: 'diy-corsi-rosenthal-workshop',
    title: 'Bulk MERV-13 Corsi-Rosenthal Filter Build Workshop',
    summary:
      'Host a weekend neighborhood build session using wholesale MERV-13 filter packs so households assemble high-CADR air scrubbers at a fraction of retail cost.',
    targetSources: [
      'traffic_nox',
      'solid_fuel_wood_coal',
      'regional_haze_biomass',
      'mixed_industrial',
    ],
    targetInversions: ['nocturnal_morning', 'persistent_basin', 'mild_stagnant'],
    pm25GramsPerHouseholdDay: 1.8,
    co2eKgPerHouseholdDay: 0.6,
    corridorExposureDropPct: 5.0,
    implementationNotes:
      'Bulk cartons of 12+ MERV-13 filters cut per-home build cost by ~35% and equip classrooms and senior apartments in one afternoon.',
    tags: ['diy-filtration', 'merv13', 'low-cost', 'workshop'],
    difficulty: 'quick_start',
  },
];

export function getPlaybookById(id: string): CommunityPlaybook | undefined {
  return COMMUNITY_PLAYBOOKS.find((pb) => pb.id === id);
}

function sourceLabel(source: DominantSmogSource): string {
  switch (source) {
    case 'traffic_nox':
      return 'traffic NOx and urban canyon exhaust';
    case 'solid_fuel_wood_coal':
      return 'residential solid-fuel wood and coal smoke';
    case 'regional_haze_biomass':
      return 'regional biomass haze and open burning';
    case 'mixed_industrial':
      return 'mixed industrial plumes and resuspended corridor dust';
  }
}

function inversionLabel(pattern: InversionPattern): string {
  switch (pattern) {
    case 'nocturnal_morning':
      return 'nocturnal and morning radiation trapping';
    case 'persistent_basin':
      return 'multi-day cold-pool basin stagnation';
    case 'mild_stagnant':
      return 'calm urban street-canyon stagnation';
  }
}

export function getPlaybooksForLocation(
  location: Pick<LocationContext, 'dominantSource' | 'inversionPattern' | 'pm25'>,
): RankedCommunityPlaybook[] {
  const ranked: RankedCommunityPlaybook[] = COMMUNITY_PLAYBOOKS.map((pb) => {
    const sourceMatch = pb.targetSources.includes(location.dominantSource);
    const primarySourceMatch = pb.targetSources[0] === location.dominantSource;
    const inversionMatch = pb.targetInversions.includes(location.inversionPattern);

    let relevanceScore = 20;
    if (sourceMatch) relevanceScore += 60;
    if (primarySourceMatch) relevanceScore += 15;
    if (inversionMatch) relevanceScore += 25;
    if (
      location.pm25 >= 150 &&
      pb.tags.some(
        (t) =>
          t === 'clean-air-room' ||
          t === 'diy-filtration' ||
          t === 'zero-burning',
      )
    ) {
      relevanceScore += 8;
    }

    const matchTier: RankedCommunityPlaybook['matchTier'] =
      sourceMatch && inversionMatch
        ? 'primary'
        : sourceMatch || inversionMatch
          ? 'secondary'
          : 'general';

    const matchRationale = sourceMatch
      ? `Directly targets ${sourceLabel(location.dominantSource)} during ${inversionLabel(location.inversionPattern)}.`
      : inversionMatch
        ? `Well-suited for ${inversionLabel(location.inversionPattern)} and adds cross-cutting community protection.`
        : `Provides general household and neighborhood resilience alongside source-specific playbooks.`;

    return {
      ...pb,
      matchTier,
      relevanceScore,
      matchRationale,
    };
  });

  ranked.sort(
    (a, b) =>
      b.relevanceScore - a.relevanceScore ||
      b.pm25GramsPerHouseholdDay - a.pm25GramsPerHouseholdDay ||
      a.id.localeCompare(b.id),
  );

  return ranked;
}

export function computeCommunityImpact(
  location: LocationContext,
  householdsParticipating: number,
  selectedPlaybookIds: string[],
): CommunityImpactSummary {
  const households = Number.isFinite(householdsParticipating)
    ? Math.max(0, Math.round(householdsParticipating))
    : 0;

  const seen = new Set<string>();
  const validPlaybooks: CommunityPlaybook[] = [];
  for (const id of selectedPlaybookIds) {
    if (!seen.has(id)) {
      const pb = getPlaybookById(id);
      if (pb) {
        seen.add(id);
        validPlaybooks.push(pb);
      }
    }
  }

  const placeName = location.neighborhood
    ? `${location.neighborhood}, ${location.city}`
    : location.city;

  if (households === 0 || validPlaybooks.length === 0) {
    return {
      householdsParticipating: households,
      selectedPlaybookIds: validPlaybooks.map((p) => p.id),
      dailyPm25AvoidedGrams: 0,
      monthlyPm25AvoidedKg: 0,
      dailyCo2eAvoidedKg: 0,
      monthlyCo2eAvoidedTonnes: 0,
      estimatedCorridorPm25DropPct: 0,
      vulnerableResidentsProtectedEstimate: 0,
      equivalentCarsOffRoadPerDay: 0,
      collectiveNarrative: `Select at least 1 participating household and 1 neighborhood playbook in ${placeName} to model collective airshed gains.`,
    };
  }

  let perHouseholdPm25Grams = 0;
  let perHouseholdCo2eKg = 0;
  let maxCorridorRaw = 0;

  for (const pb of validPlaybooks) {
    const matchMultiplier =
      1.0 +
      (pb.targetSources.includes(location.dominantSource) ? 0.15 : 0) +
      (pb.targetInversions.includes(location.inversionPattern) ? 0.10 : 0);

    perHouseholdPm25Grams += pb.pm25GramsPerHouseholdDay * matchMultiplier;
    perHouseholdCo2eKg += pb.co2eKgPerHouseholdDay * matchMultiplier;
    maxCorridorRaw += pb.corridorExposureDropPct * matchMultiplier;
  }

  const dailyPm25AvoidedGrams = round2(households * perHouseholdPm25Grams);
  const monthlyPm25AvoidedKg = round2((dailyPm25AvoidedGrams * 30) / 1000);
  const dailyCo2eAvoidedKg = round2(households * perHouseholdCo2eKg);
  const monthlyCo2eAvoidedTonnes = round3((dailyCo2eAvoidedKg * 30) / 1000);

  const maxCorridorDropPct = Math.min(42, maxCorridorRaw);
  const adoptionFraction = 1 - Math.exp(-households / 180);
  const estimatedCorridorPm25DropPct = round1(
    maxCorridorDropPct * adoptionFraction,
  );

  const vulnerableResidentsProtectedEstimate = Math.round(
    households * 1.22 * (1 + estimatedCorridorPm25DropPct / 100),
  );
  const equivalentCarsOffRoadPerDay = round1(dailyCo2eAvoidedKg / 4.18);

  const topPlaybookNames = validPlaybooks
    .slice(0, 3)
    .map((p) => p.title)
    .join(', ');

  const collectiveNarrative =
    `When ${households} households in ${placeName} (currently ${Math.round(location.pm25)} µg/m³ PM2.5, AQI ${Math.round(location.aqi)}) coordinate ${topPlaybookNames} against ${sourceLabel(location.dominantSource)} under ${inversionLabel(location.inversionPattern)}, the block prevents ${monthlyPm25AvoidedKg} kg of fine particulate emissions and ${monthlyCo2eAvoidedTonnes} tonnes of CO2e per month — matching ~${equivalentCarsOffRoadPerDay} cars off the road daily, trimming local corridor exposure by ~${estimatedCorridorPm25DropPct}%, and shielding an estimated ${vulnerableResidentsProtectedEstimate} children, seniors, and respiratory-sensitive residents.`;

  return {
    householdsParticipating: households,
    selectedPlaybookIds: validPlaybooks.map((p) => p.id),
    dailyPm25AvoidedGrams,
    monthlyPm25AvoidedKg,
    dailyCo2eAvoidedKg,
    monthlyCo2eAvoidedTonnes,
    estimatedCorridorPm25DropPct,
    vulnerableResidentsProtectedEstimate,
    equivalentCarsOffRoadPerDay,
    collectiveNarrative,
  };
}

export const SEEDED_COMMUNITY_HUBS: readonly CommunityHub[] = [
  {
    id: 'hub-south-delhi-rwa',
    name: 'South Delhi RWA Clean-Air Circle',
    city: 'New Delhi',
    neighborhood: 'Hauz Khas & Aurobindo Marg',
    householdsParticipating: 145,
    focusTags: ['zero-burning', 'clean-air-room', 'diy-filtration'],
    location: {
      id: 'delhi-ncr',
      city: 'New Delhi',
      neighborhood: 'Hauz Khas & Aurobindo Marg',
      pm25: 310,
      aqi: aqiFromPm25(310),
      dominantSource: 'regional_haze_biomass',
      tempC: 9,
      humidityPct: 78,
      inversionPattern: 'nocturnal_morning',
      sourceProvenance: 'curated',
    },
    selectedPlaybookIds: [
      'zero-leaf-waste-burn-watch',
      'neighborhood-clean-air-shelter',
      'diy-corsi-rosenthal-workshop',
    ],
    createdAt: '2026-11-20T08:00:00.000Z',
  },
  {
    id: 'hub-salt-lake-east-bench',
    name: 'Salt Lake East Bench Wood-Smoke & Basin Watch',
    city: 'Salt Lake City',
    neighborhood: 'East Bench & Foothill Corridor',
    householdsParticipating: 85,
    focusTags: ['no-burn-alert', 'wood-smoke', 'weatherization'],
    location: {
      id: 'salt-lake-basin',
      city: 'Salt Lake City',
      neighborhood: 'East Bench & Foothill Corridor',
      pm25: 85,
      aqi: aqiFromPm25(85),
      dominantSource: 'solid_fuel_wood_coal',
      tempC: -3,
      humidityPct: 68,
      inversionPattern: 'persistent_basin',
      sourceProvenance: 'curated',
    },
    selectedPlaybookIds: [
      'clean-burn-alert-pledge',
      'heat-pump-bulk-weatherization',
      'diy-corsi-rosenthal-workshop',
    ],
    createdAt: '2026-11-20T08:15:00.000Z',
  },
  {
    id: 'hub-lahore-canal-corridor',
    name: 'Lahore Canal Corridor Commuter Pool',
    city: 'Lahore',
    neighborhood: 'Canal Bank & Gulberg III',
    householdsParticipating: 210,
    focusTags: ['corridor', 'shuttle', 'school-corridor', 'road-dust'],
    location: {
      id: 'lahore-corridor',
      city: 'Lahore',
      neighborhood: 'Canal Bank & Gulberg III',
      pm25: 345,
      aqi: aqiFromPm25(345),
      dominantSource: 'mixed_industrial',
      tempC: 10,
      humidityPct: 80,
      inversionPattern: 'nocturnal_morning',
      sourceProvenance: 'curated',
    },
    selectedPlaybookIds: [
      'corridor-transit-ev-shuttle',
      'school-gate-no-idling',
      'dust-suppression-civic-watch',
    ],
    createdAt: '2026-11-20T08:30:00.000Z',
  },
  {
    id: 'hub-london-hackney-coop',
    name: 'Hackney & Stoke Newington Winter Clean-Air Co-op',
    city: 'London',
    neighborhood: 'Hackney Central & Clapton',
    householdsParticipating: 64,
    focusTags: ['school-corridor', 'carpool', 'urban-canyon'],
    location: {
      id: 'london-urban',
      city: 'London',
      neighborhood: 'Hackney Central & Clapton',
      pm25: 52,
      aqi: aqiFromPm25(52),
      dominantSource: 'traffic_nox',
      tempC: 4,
      humidityPct: 84,
      inversionPattern: 'mild_stagnant',
      sourceProvenance: 'curated',
    },
    selectedPlaybookIds: [
      'school-gate-no-idling',
      'inversion-alert-carpool-pod',
      'low-emission-delivery-window',
    ],
    createdAt: '2026-11-20T08:45:00.000Z',
  },
];

// --- Isomorphic URL-Safe Plan Share Helpers (Node 22 + Browser) ---

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodePlanPayload(payload: ShareablePlanPayload): string {
  const validated = ShareablePlanPayloadSchema.parse(payload);
  const json = JSON.stringify(validated);
  const bytes = new TextEncoder().encode(json);
  const base64 = bytesToBase64(bytes);
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodePlanPayload(
  encoded: string,
): { ok: true; data: ShareablePlanPayload } | { ok: false; error: string } {
  if (typeof encoded !== 'string' || encoded.trim().length === 0) {
    return { ok: false, error: 'Share payload is empty.' };
  }

  try {
    const normalized = encoded.trim().replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
      return { ok: false, error: 'Invalid share link encoding.' };
    }
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const bytes = base64ToBytes(padded);
    const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const parsed: unknown = JSON.parse(json);
    const result = ShareablePlanPayloadSchema.safeParse(parsed);
    if (result.success) {
      return { ok: true, data: result.data };
    }

    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      const locObj =
        record.location && typeof record.location === 'object'
          ? (record.location as Record<string, unknown>)
          : null;
      const cityLabel =
        locObj && typeof locObj.city === 'string' && locObj.city.trim().length > 0
          ? locObj.city.trim()
          : 'Household';
      const normalized = {
        ...record,
        v: record.v ?? 1,
        title:
          typeof record.title === 'string' && record.title.trim().length > 0
            ? record.title.trim()
            : `${cityLabel} Winter Smog Plan`,
        selectedActionIds: Array.isArray(record.selectedActionIds)
          ? record.selectedActionIds
          : [],
      };
      const fallbackResult = ShareablePlanPayloadSchema.safeParse(normalized);
      if (fallbackResult.success) {
        return { ok: true, data: fallbackResult.data };
      }
    }

    return {
      ok: false,
      error: 'Share link data failed validation and could not be loaded.',
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to decode shared plan link. It may be truncated or corrupted.',
    };
  }
}
