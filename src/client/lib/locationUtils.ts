import { DEFAULT_LOCATION_PRESET, getLocationPresetById } from '../../shared/presets.js';
import { GuidanceRequestSchema, formatZodFieldErrors } from '../../shared/schemas.js';
import type {
  AqiLookupResponse,
  HouseholdProfile,
  LocationContext,
} from '../../shared/types.js';

export interface Pm25SeverityInfo {
  label: 'Moderate' | 'High' | 'Severe' | 'Hazardous';
  tone: 'clean' | 'amber' | 'severe';
}

export function getPm25Severity(pm25: number): Pm25SeverityInfo {
  if (!Number.isFinite(pm25) || pm25 < 35) {
    return { label: 'Moderate', tone: 'clean' };
  }
  if (pm25 < 90) {
    return { label: 'High', tone: 'amber' };
  }
  if (pm25 < 200) {
    return { label: 'Severe', tone: 'severe' };
  }
  return { label: 'Hazardous', tone: 'severe' };
}

export function sanitizeLocationForRequest(loc: LocationContext): LocationContext {
  const { id, ...withoutId } = loc;
  const trimmedId = typeof id === 'string' ? id.trim() : '';

  if (loc.sourceProvenance === 'curated' && trimmedId.length > 0) {
    const preset = getLocationPresetById(trimmedId);
    if (
      preset &&
      preset.city === loc.city &&
      preset.neighborhood === loc.neighborhood &&
      preset.pm25 === loc.pm25 &&
      preset.aqi === loc.aqi &&
      preset.dominantSource === loc.dominantSource &&
      preset.tempC === loc.tempC &&
      preset.humidityPct === loc.humidityPct &&
      preset.inversionPattern === loc.inversionPattern
    ) {
      return {
        ...withoutId,
        id: preset.id,
      };
    }
  }

  return withoutId;
}

export function applyLiveAqiToLocation(
  prev: LocationContext,
  lookup: AqiLookupResponse,
): LocationContext {
  const { id: _omitted, ...rest } = prev;
  return {
    ...rest,
    city: lookup.city,
    pm25: lookup.pm25,
    aqi: lookup.aqi,
    tempC: lookup.tempC ?? prev.tempC,
    humidityPct: lookup.humidityPct ?? prev.humidityPct,
    sourceProvenance: lookup.source === 'live' ? 'live' : 'custom',
  };
}

export function validateIntakeClient(
  location: LocationContext,
  household: HouseholdProfile,
): Record<string, string> {
  const sanitizedLocation = sanitizeLocationForRequest(location);
  const cleanedHousehold: HouseholdProfile = {
    ...household,
    customNotes:
      household.customNotes && household.customNotes.trim().length > 0
        ? household.customNotes.trim()
        : undefined,
  };
  const result = GuidanceRequestSchema.safeParse({
    location: sanitizedLocation,
    household: cleanedHousehold,
  });
  if (result.success) {
    return {};
  }
  return formatZodFieldErrors(result.error).fieldErrors ?? {};
}

export function createDefaultLocation(): LocationContext {
  const {
    label: _label,
    regionTag: _regionTag,
    winterContextNote: _note,
    ...location
  } = DEFAULT_LOCATION_PRESET;
  return location;
}
