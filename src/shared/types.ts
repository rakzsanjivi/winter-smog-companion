// Exact shared domain contracts matching PROJECT.md § Interface Contracts

export type DominantSmogSource =
  | 'traffic_nox'
  | 'solid_fuel_wood_coal'
  | 'regional_haze_biomass'
  | 'mixed_industrial';

export type DominantSource = DominantSmogSource;

export type InversionPattern =
  | 'nocturnal_morning'
  | 'persistent_basin'
  | 'mild_stagnant';

export type LocationProvenance = 'curated' | 'custom' | 'live';

export interface LocationContext {
  id?: string;
  city: string;
  neighborhood: string;
  pm25: number;
  aqi: number;
  dominantSource: DominantSmogSource;
  tempC: number;
  humidityPct: number;
  inversionPattern: InversionPattern;
  sourceProvenance: LocationProvenance;
}

export type HealthSensitivity =
  | 'none'
  | 'asthma_copd'
  | 'cardiovascular_elderly'
  | 'pregnant';

export type CommuteMode =
  | 'car_solo'
  | 'two_wheeler'
  | 'diesel_bus'
  | 'electric_metro_rail'
  | 'walking_cycling'
  | 'remote_wfh';

export type ScheduleFlexibility =
  | 'fixed_peak'
  | 'flexible_offpeak'
  | 'remote_capable';

export type HeatingFuel =
  | 'electric_heat_pump'
  | 'piped_gas_central'
  | 'wood_fireplace_stove'
  | 'coal_kerosene_heater'
  | 'unheated_drafty';

export type CookingFuel =
  | 'induction_electric'
  | 'piped_gas'
  | 'lpg_cylinder'
  | 'solid_biomass';

export type KitchenExhaust =
  | 'ducted_hood'
  | 'recirculating_fan'
  | 'window_only'
  | 'none';

export type HousingType =
  | 'apartment_highrise'
  | 'older_leaky_house'
  | 'modern_sealed_home'
  | 'ground_floor_roadside';

export type FiltrationType =
  | 'none'
  | 'single_hepa'
  | 'diy_box_fan'
  | 'central_merv13';

export type BudgetTier =
  | 'zero_cost'
  | 'low_cost_diy'
  | 'moderate_upgrade';

export interface HouseholdProfile {
  householdSize: number;
  hasChildren: boolean;
  hasElderly: boolean;
  sensitivity: HealthSensitivity;
  commuteMode: CommuteMode;
  commuteKmOneWay: number;
  scheduleFlexibility: ScheduleFlexibility;
  heatingFuel: HeatingFuel;
  cookingFuel: CookingFuel;
  kitchenExhaust: KitchenExhaust;
  housingType: HousingType;
  filtration: FiltrationType;
  budgetTier: BudgetTier;
  customNotes?: string;
}

export type RecommendationCategory =
  | 'low_emission_routine'
  | 'indoor_air_hack'
  | 'sustainable_alternative';

export type RiskLevel = 'moderate' | 'high' | 'severe' | 'hazardous';

export interface DirectImpact {
  inhaledPm25ReductionPct: number;
  inhaledPm25SavedUgDay: number;
  indoorPm25AfterUgM3: number;
  avoidedPm25GramsDay: number;
  avoidedCo2eKgDay: number;
  causalExplanation: string;
}

export interface RecommendationItem {
  id: string;
  category: RecommendationCategory;
  title: string;
  summary: string;
  timingOrTrigger: string;
  steps: string[];
  directImpact: DirectImpact;
  feasibilityTag: string;
  costTier: BudgetTier;
}

export interface HourlyDispersionPoint {
  hour: number;
  label: string;
  outdoorPm25: number;
  riskLevel: RiskLevel;
}

export interface ExposureBaseline {
  inhaledPm25UgDay: number;
  indoorPm25UgM3: number;
  householdPm25GramsDay: number;
  householdCo2eKgDay: number;
}

export interface ExposureAfterSelection {
  inhaledPm25UgDay: number;
  indoorPm25UgM3: number;
  inhaledReductionPct: number;
  avoidedPm25GramsDay: number;
  avoidedCo2eKgDay: number;
}

export interface SituationBrief {
  headline: string;
  diagnosis: string;
  bestOutdoorWindow: string;
  peakRiskWindow: string;
  primaryDrivers: string[];
}

export interface ProviderMeta {
  engine: 'local-reasoning' | 'live-llm';
  model?: string;
  generatedAt: string;
}

export interface GuidanceResponse {
  situationBrief: SituationBrief;
  hourlyCurve: HourlyDispersionPoint[];
  baseline: ExposureBaseline;
  afterSelection: ExposureAfterSelection;
  recommendations: RecommendationItem[];
  selectedActionIds: string[];
  providerMeta: ProviderMeta;
}

// --- API, Presets, Community & Plan Contracts ---

export interface GuidanceRequest {
  location: LocationContext;
  household: HouseholdProfile;
  selectedActionIds?: string[];
}

export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantRequest {
  question: string;
  location: LocationContext;
  household: HouseholdProfile;
  activeActionIds: string[];
  history?: AssistantMessage[];
}

export interface AssistantResponse {
  answer: string;
  impactHighlight?: {
    metric: string;
    delta: string;
    explanation: string;
  };
  followUpSuggestions: string[];
  providerMeta: ProviderMeta;
}

export interface AqiLookupResponse {
  source: 'live' | 'preset-fallback';
  city: string;
  pm25: number;
  aqi: number;
  tempC?: number;
  humidityPct?: number;
  note: string;
}

export interface CommunityPlaybook {
  id: string;
  title: string;
  summary: string;
  targetSources: DominantSmogSource[];
  targetInversions: InversionPattern[];
  pm25GramsPerHouseholdDay: number;
  co2eKgPerHouseholdDay: number;
  corridorExposureDropPct: number;
  implementationNotes: string;
  tags: string[];
  difficulty: 'quick_start' | 'coordinated' | 'infrastructure';
}

export type NeighborhoodPlaybook = CommunityPlaybook;

export interface RankedCommunityPlaybook extends CommunityPlaybook {
  matchTier: 'primary' | 'secondary' | 'general';
  relevanceScore: number;
  matchRationale: string;
}

export interface CommunityImpactSummary {
  householdsParticipating: number;
  selectedPlaybookIds: string[];
  dailyPm25AvoidedGrams: number;
  monthlyPm25AvoidedKg: number;
  dailyCo2eAvoidedKg: number;
  monthlyCo2eAvoidedTonnes: number;
  estimatedCorridorPm25DropPct: number;
  vulnerableResidentsProtectedEstimate: number;
  equivalentCarsOffRoadPerDay: number;
  collectiveNarrative: string;
}

export interface CommunityHubInput {
  name: string;
  city: string;
  neighborhood: string;
  householdsParticipating: number;
  focusTags: string[];
  location: LocationContext;
  selectedPlaybookIds: string[];
}

export interface CommunityHub extends CommunityHubInput {
  id: string;
  createdAt: string;
  impactSummary?: CommunityImpactSummary;
}

export interface SavedPlanInput {
  title: string;
  location: LocationContext;
  household: HouseholdProfile;
  selectedActionIds: string[];
  hubId?: string;
}

export interface SavedPlan extends SavedPlanInput {
  id: string;
  createdAt: string;
  sharePath?: string;
  summarySnapshot?: {
    inhaledPm25BaselineUgDay: number;
    inhaledPm25AfterUgDay: number;
    inhaledReductionPct: number;
    avoidedPm25GramsDay: number;
    avoidedCo2eKgDay: number;
  };
}

export interface ShareablePlanPayload {
  v: 1;
  title: string;
  location: LocationContext;
  household: HouseholdProfile;
  selectedActionIds: string[];
  hubId?: string;
}

export interface LocationPreset extends LocationContext {
  id: string;
  label: string;
  regionTag: string;
  winterContextNote: string;
}

export interface DemoPersona {
  id: string;
  name: string;
  shortLabel: string;
  tagline: string;
  recommendedLocationId: string;
  profile: HouseholdProfile;
}

export interface ApiErrorResponse {
  error: string;
  fieldErrors?: Record<string, string>;
}
