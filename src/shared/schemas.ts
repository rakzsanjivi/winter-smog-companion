import { z } from 'zod';
import type { ApiErrorResponse } from './types.js';

export const DominantSmogSourceSchema = z.enum([
  'traffic_nox',
  'solid_fuel_wood_coal',
  'regional_haze_biomass',
  'mixed_industrial',
]);

export const InversionPatternSchema = z.enum([
  'nocturnal_morning',
  'persistent_basin',
  'mild_stagnant',
]);

export const LocationProvenanceSchema = z.enum(['curated', 'custom', 'live']);

export const LocationContextSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  city: z
    .string()
    .trim()
    .min(1, 'City name is required')
    .max(120, 'City name must be 120 characters or less'),
  neighborhood: z
    .string()
    .trim()
    .min(1, 'Neighborhood or district is required')
    .max(160, 'Neighborhood must be 160 characters or less'),
  pm25: z
    .number()
    .finite('PM2.5 must be a valid number')
    .min(0, 'PM2.5 must be 0 or greater')
    .max(1500, 'PM2.5 must be 1500 µg/m³ or less'),
  aqi: z
    .number()
    .finite('AQI must be a valid number')
    .min(0, 'AQI cannot be negative')
    .max(999, 'AQI cannot exceed 999'),
  dominantSource: DominantSmogSourceSchema,
  tempC: z
    .number()
    .finite('Temperature must be a valid number')
    .min(-50, 'Temperature must be at least -50°C')
    .max(55, 'Temperature cannot exceed 55°C'),
  humidityPct: z
    .number()
    .finite('Humidity must be a valid number')
    .min(0, 'Humidity cannot be negative')
    .max(100, 'Humidity cannot exceed 100%'),
  inversionPattern: InversionPatternSchema,
  sourceProvenance: LocationProvenanceSchema.default('custom'),
});

export const HouseholdProfileSchema = z.object({
  householdSize: z
    .number()
    .int('Household size must be a whole number')
    .min(1, 'Household size must be at least 1')
    .max(20, 'Household size cannot exceed 20'),
  hasChildren: z.boolean(),
  hasElderly: z.boolean(),
  sensitivity: z.enum([
    'none',
    'asthma_copd',
    'cardiovascular_elderly',
    'pregnant',
  ]),
  commuteMode: z.enum([
    'car_solo',
    'two_wheeler',
    'diesel_bus',
    'electric_metro_rail',
    'walking_cycling',
    'remote_wfh',
  ]),
  commuteKmOneWay: z
    .number()
    .finite('Commute distance must be a valid number')
    .min(0, 'Commute distance cannot be negative')
    .max(200, 'One-way commute distance cannot exceed 200 km'),
  scheduleFlexibility: z.enum([
    'fixed_peak',
    'flexible_offpeak',
    'remote_capable',
  ]),
  heatingFuel: z.enum([
    'electric_heat_pump',
    'piped_gas_central',
    'wood_fireplace_stove',
    'coal_kerosene_heater',
    'unheated_drafty',
  ]),
  cookingFuel: z.enum([
    'induction_electric',
    'piped_gas',
    'lpg_cylinder',
    'solid_biomass',
  ]),
  kitchenExhaust: z.enum([
    'ducted_hood',
    'recirculating_fan',
    'window_only',
    'none',
  ]),
  housingType: z.enum([
    'apartment_highrise',
    'older_leaky_house',
    'modern_sealed_home',
    'ground_floor_roadside',
  ]),
  filtration: z.enum([
    'none',
    'single_hepa',
    'diy_box_fan',
    'central_merv13',
  ]),
  budgetTier: z.enum(['zero_cost', 'low_cost_diy', 'moderate_upgrade']),
  customNotes: z
    .string()
    .trim()
    .max(500, 'Notes cannot exceed 500 characters')
    .optional(),
});

export const GuidanceRequestSchema = z.object({
  location: LocationContextSchema,
  household: HouseholdProfileSchema,
  selectedActionIds: z
    .array(z.string().trim().min(1).max(80))
    .max(30)
    .optional(),
});

export const AssistantMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(2000),
});

export const AssistantRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Assistant question cannot be empty')
    .max(1000, 'Question must be 1000 characters or less'),
  location: LocationContextSchema,
  household: HouseholdProfileSchema,
  activeActionIds: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  history: z.array(AssistantMessageSchema).max(20).optional(),
});

export const CommunityHubInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Community hub name is required')
    .max(120, 'Hub name must be 120 characters or less'),
  city: z
    .string()
    .trim()
    .min(1, 'City is required')
    .max(120, 'City must be 120 characters or less'),
  neighborhood: z
    .string()
    .trim()
    .min(1, 'Neighborhood is required')
    .max(160, 'Neighborhood must be 160 characters or less'),
  householdsParticipating: z
    .number()
    .int('Participating households must be a whole number')
    .min(1, 'At least 1 household must participate')
    .max(100000, 'Participating households cannot exceed 100,000'),
  focusTags: z
    .array(z.string().trim().min(1).max(50))
    .min(1, 'Provide at least one focus tag')
    .max(12),
  location: LocationContextSchema,
  selectedPlaybookIds: z
    .array(z.string().trim().min(1).max(80))
    .max(20)
    .default([]),
});

export const CreateCommunityHubSchema = CommunityHubInputSchema;

export const CommunityHubSchema = CommunityHubInputSchema.extend({
  id: z.string().trim().min(1).max(80),
  createdAt: z.string().refine((v) => !Number.isNaN(Date.parse(v)), {
    message: 'createdAt must be a valid ISO datetime string',
  }),
});

export const SavedPlanInputSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Plan title is required')
    .max(140, 'Plan title must be 140 characters or less'),
  location: LocationContextSchema,
  household: HouseholdProfileSchema,
  selectedActionIds: z.array(z.string().trim().min(1).max(80)).max(30),
  hubId: z.string().trim().min(1).max(80).optional(),
});

export const CreatePlanSchema = SavedPlanInputSchema;

export const SavedPlanSchema = SavedPlanInputSchema.extend({
  id: z.string().trim().min(1).max(80),
  createdAt: z.string().refine((v) => !Number.isNaN(Date.parse(v)), {
    message: 'createdAt must be a valid ISO datetime string',
  }),
  sharePath: z.string().trim().min(1).optional(),
});

export const ShareablePlanPayloadSchema = SavedPlanInputSchema.extend({
  v: z.literal(1),
});

export function formatZodFieldErrors(error: z.ZodError): ApiErrorResponse {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const fieldPath =
      issue.path.length > 0 ? issue.path.map(String).join('.') : '_root';
    if (!fieldErrors[fieldPath]) {
      fieldErrors[fieldPath] = issue.message;
    }
  }
  const first = Object.entries(fieldErrors)[0];
  return {
    error: first
      ? `Validation failed (${first[0]}: ${first[1]})`
      : 'Invalid request payload',
    fieldErrors,
  };
}
