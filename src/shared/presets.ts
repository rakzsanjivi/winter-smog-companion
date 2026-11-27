import { aqiFromPm25 } from './exposureEngine.js';
import type { DemoPersona, LocationPreset } from './types.js';

export const LOCATION_PRESETS: readonly LocationPreset[] = [
  {
    id: 'delhi-ncr',
    label: 'Delhi NCR (Severe Inversion)',
    regionTag: 'Indo-Gangetic Plain',
    winterContextNote:
      'Strong nocturnal radiation inversion traps regional biomass haze and corridor exhaust until midday sun warms the surface.',
    city: 'Delhi NCR',
    neighborhood: 'Rohini & Anand Vihar Corridor',
    pm25: 245,
    aqi: aqiFromPm25(245),
    dominantSource: 'regional_haze_biomass',
    tempC: 11,
    humidityPct: 76,
    inversionPattern: 'nocturnal_morning',
    sourceProvenance: 'curated',
  },
  {
    id: 'salt-lake-basin',
    label: 'Salt Lake Basin (Cold-Pool Trap)',
    regionTag: 'Mountain Valley Basin',
    winterContextNote:
      'Snow-covered valley floor locks cold air beneath a warm lid for days, concentrating wood-smoke and valley emissions.',
    city: 'Salt Lake City',
    neighborhood: 'Central Valley Floor',
    pm25: 62,
    aqi: aqiFromPm25(62),
    dominantSource: 'solid_fuel_wood_coal',
    tempC: -4,
    humidityPct: 68,
    inversionPattern: 'persistent_basin',
    sourceProvenance: 'curated',
  },
  {
    id: 'beijing',
    label: 'Beijing (Winter Basin Haze)',
    regionTag: 'North China Plain',
    winterContextNote:
      'Sub-freezing stagnant basin episodes combine regional industrial plumes and ring-road emissions before cold fronts clear the air.',
    city: 'Beijing',
    neighborhood: 'Chaoyang Ring Corridor',
    pm25: 135,
    aqi: aqiFromPm25(135),
    dominantSource: 'mixed_industrial',
    tempC: -2,
    humidityPct: 42,
    inversionPattern: 'persistent_basin',
    sourceProvenance: 'curated',
  },
  {
    id: 'london',
    label: 'London (Damp Street Canyon)',
    regionTag: 'Temperate Maritime Urban',
    winterContextNote:
      'Calm, high-humidity winter days stall roadway NOx and secondary aerosols inside narrow street canyons during rush hours.',
    city: 'London',
    neighborhood: 'Marylebone & Tower Hamlets',
    pm25: 38,
    aqi: aqiFromPm25(38),
    dominantSource: 'traffic_nox',
    tempC: 5,
    humidityPct: 84,
    inversionPattern: 'mild_stagnant',
    sourceProvenance: 'curated',
  },
  {
    id: 'lahore',
    label: 'Lahore (Extreme Fog-Smog)',
    regionTag: 'Ravi River Basin',
    winterContextNote:
      'High winter humidity swells fine biomass and brick/corridor particulates into dense morning smog layers.',
    city: 'Lahore',
    neighborhood: 'Gulberg & Ravi Basin',
    pm25: 310,
    aqi: aqiFromPm25(310),
    dominantSource: 'regional_haze_biomass',
    tempC: 12,
    humidityPct: 82,
    inversionPattern: 'nocturnal_morning',
    sourceProvenance: 'curated',
  },
];

export const DEFAULT_LOCATION_PRESET: LocationPreset = LOCATION_PRESETS[0];

export function getLocationPresetById(id: string): LocationPreset | undefined {
  return LOCATION_PRESETS.find((preset) => preset.id === id);
}

export const DEMO_PERSONAS: readonly DemoPersona[] = [
  {
    id: 'persona-asthma-family',
    name: 'Asthmatic Child Family',
    shortLabel: 'Asthma Family',
    tagline: '4-person leaky home, wood stove, car commute, DIY budget',
    recommendedLocationId: 'delhi-ncr',
    profile: {
      householdSize: 4,
      hasChildren: true,
      hasElderly: false,
      sensitivity: 'asthma_copd',
      commuteMode: 'car_solo',
      commuteKmOneWay: 14,
      scheduleFlexibility: 'flexible_offpeak',
      heatingFuel: 'wood_fireplace_stove',
      cookingFuel: 'lpg_cylinder',
      kitchenExhaust: 'window_only',
      housingType: 'older_leaky_house',
      filtration: 'none',
      budgetTier: 'low_cost_diy',
      customNotes:
        '7-year-old uses rescue inhaler on cold mornings; wood stove runs evenings.',
    },
  },
  {
    id: 'persona-senior-cardiac',
    name: 'Senior Cardiac Couple',
    shortLabel: 'Senior Couple',
    tagline: 'High-rise couple, strict zero-cost budget, midday walk routine',
    recommendedLocationId: 'salt-lake-basin',
    profile: {
      householdSize: 2,
      hasChildren: false,
      hasElderly: true,
      sensitivity: 'cardiovascular_elderly',
      commuteMode: 'electric_metro_rail',
      commuteKmOneWay: 6,
      scheduleFlexibility: 'flexible_offpeak',
      heatingFuel: 'piped_gas_central',
      cookingFuel: 'piped_gas',
      kitchenExhaust: 'recirculating_fan',
      housingType: 'apartment_highrise',
      filtration: 'none',
      budgetTier: 'zero_cost',
      customNotes:
        'Strict zero-cost budget; needs safest midday walking window.',
    },
  },
  {
    id: 'persona-wfh-roadside',
    name: 'Roadside WFH Household',
    shortLabel: 'Roadside WFH',
    tagline: 'Ground-floor arterial apartment, remote work, unvented gas stove',
    recommendedLocationId: 'london-urban',
    profile: {
      householdSize: 2,
      hasChildren: false,
      hasElderly: false,
      sensitivity: 'none',
      commuteMode: 'remote_wfh',
      commuteKmOneWay: 0,
      scheduleFlexibility: 'remote_capable',
      heatingFuel: 'electric_heat_pump',
      cookingFuel: 'piped_gas',
      kitchenExhaust: 'none',
      housingType: 'ground_floor_roadside',
      filtration: 'single_hepa',
      budgetTier: 'moderate_upgrade',
      customNotes:
        'Arterial traffic outside street-facing rooms; daily dinner cooking without range hood.',
    },
  },
];

export const HOUSEHOLD_PERSONAS = DEMO_PERSONAS;

export function getDemoPersonaById(id: string): DemoPersona | undefined {
  return DEMO_PERSONAS.find((persona) => persona.id === id);
}
