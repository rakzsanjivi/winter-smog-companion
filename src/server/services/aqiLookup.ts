import { z } from 'zod';
import { aqiFromPm25 } from '../../shared/exposureEngine.js';
import { LOCATION_PRESETS } from '../../shared/presets.js';
import type { AqiLookupResponse } from '../../shared/types.js';

const optionalFiniteCoord = (min: number, max: number, label: string) =>
  z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.coerce
      .number()
      .finite(`${label} must be a valid number`)
      .min(min, `${label} must be >= ${min}`)
      .max(max, `${label} must be <= ${max}`)
      .optional(),
  );

export const AqiLookupQuerySchema = z.object({
  city: z
    .string()
    .trim()
    .min(1, 'City name is required')
    .max(120, 'City name must be 120 characters or less'),
  lat: optionalFiniteCoord(-90, 90, 'Latitude'),
  lon: optionalFiniteCoord(-180, 180, 'Longitude'),
});

export interface AqiLookupOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_AQI_TIMEOUT_MS = 2500;

interface CuratedWinterProfile {
  aliases: readonly string[];
  city: string;
  pm25: number;
  tempC: number;
  humidityPct: number;
}

const EXTRA_CURATED_WINTER_CITIES: readonly CuratedWinterProfile[] = [
  {
    aliases: ['kathmandu'],
    city: 'Kathmandu',
    pm25: 112,
    tempC: 7,
    humidityPct: 72,
  },
  {
    aliases: ['ulaanbaatar', 'ulan bator'],
    city: 'Ulaanbaatar',
    pm25: 168,
    tempC: -18,
    humidityPct: 64,
  },
  {
    aliases: ['krakow', 'kraków'],
    city: 'Krakow',
    pm25: 68,
    tempC: 1,
    humidityPct: 79,
  },
  {
    aliases: ['milan', 'milano'],
    city: 'Milan',
    pm25: 54,
    tempC: 4,
    humidityPct: 81,
  },
  {
    aliases: ['fairbanks'],
    city: 'Fairbanks',
    pm25: 58,
    tempC: -22,
    humidityPct: 66,
  },
];

const GeocodeResponseSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        latitude: z.number().finite().min(-90).max(90),
        longitude: z.number().finite().min(-180).max(180),
      }),
    )
    .min(1),
});

const AirQualityResponseSchema = z.object({
  current: z.object({
    pm2_5: z.number().finite().min(0).max(1500),
    us_aqi: z.number().finite().min(0).max(999).nullable().optional(),
  }),
});

const WeatherResponseSchema = z.object({
  current: z.object({
    temperature_2m: z.number().finite().min(-50).max(55).optional(),
    relative_humidity_2m: z.number().finite().min(0).max(100).optional(),
  }),
});

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function buildDeterministicFallback(rawCity: string): AqiLookupResponse {
  const cleaned = rawCity.trim() || 'Winter City';
  const normalized = cleaned.toLowerCase();

  for (const preset of LOCATION_PRESETS) {
    const presetCityLower = preset.city.toLowerCase();
    const presetIdLower = preset.id.toLowerCase();
    if (
      normalized === presetCityLower ||
      normalized === presetIdLower ||
      (normalized.length >= 4 && presetCityLower.includes(normalized)) ||
      normalized.includes(presetCityLower) ||
      (normalized.includes('delhi') && preset.id === 'delhi-ncr') ||
      (normalized.includes('salt lake') && preset.id === 'salt-lake-basin')
    ) {
      return {
        source: 'preset-fallback',
        city: preset.city,
        pm25: preset.pm25,
        aqi: preset.aqi,
        tempC: preset.tempC,
        humidityPct: preset.humidityPct,
        note: `Using curated winter baseline for ${preset.city} (live Open-Meteo telemetry unavailable or offline).`,
      };
    }
  }

  for (const extra of EXTRA_CURATED_WINTER_CITIES) {
    if (extra.aliases.some((alias) => normalized.includes(alias))) {
      return {
        source: 'preset-fallback',
        city: extra.city,
        pm25: extra.pm25,
        aqi: aqiFromPm25(extra.pm25),
        tempC: extra.tempC,
        humidityPct: extra.humidityPct,
        note: `Using curated winter baseline for ${extra.city} (live Open-Meteo telemetry unavailable or offline).`,
      };
    }
  }

  const hash = fnv1aHash(normalized);
  const pm25 = round1(32 + (hash % 164));
  const aqi = aqiFromPm25(pm25);
  const tempC = -4 + ((hash >>> 8) % 18);
  const humidityPct = 48 + ((hash >>> 16) % 37);

  return {
    source: 'preset-fallback',
    city: cleaned,
    pm25,
    aqi,
    tempC,
    humidityPct,
    note: `Estimated deterministic winter baseline for ${cleaned} (live Open-Meteo telemetry unavailable or timed out).`,
  };
}

export async function lookupCityAqi(
  city: string,
  lat?: number,
  lon?: number,
  options: AqiLookupOptions = {},
): Promise<AqiLookupResponse> {
  const trimmedCity = city.trim();
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  if (!trimmedCity || typeof fetchFn !== 'function') {
    return buildDeterministicFallback(trimmedCity);
  }

  const timeoutMs =
    Number.isFinite(options.timeoutMs) && (options.timeoutMs ?? 0) > 0
      ? (options.timeoutMs as number)
      : DEFAULT_AQI_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    let resolvedCity = trimmedCity;
    let resolvedLat = lat;
    let resolvedLon = lon;

    if (
      resolvedLat === undefined ||
      resolvedLon === undefined ||
      !Number.isFinite(resolvedLat) ||
      !Number.isFinite(resolvedLon)
    ) {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
        trimmedCity,
      )}&count=1&language=en&format=json`;
      const geoRes = await fetchFn(geoUrl, { signal: controller.signal });
      if (!geoRes.ok) {
        return buildDeterministicFallback(trimmedCity);
      }
      const geoJson: unknown = await geoRes.json();
      const geoParsed = GeocodeResponseSchema.safeParse(geoJson);
      if (!geoParsed.success) {
        return buildDeterministicFallback(trimmedCity);
      }
      const first = geoParsed.data.results[0];
      resolvedCity = first.name;
      resolvedLat = first.latitude;
      resolvedLon = first.longitude;
    }

    const aqUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${resolvedLat}&longitude=${resolvedLon}&current=pm2_5,us_aqi`;
    const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${resolvedLat}&longitude=${resolvedLon}&current=temperature_2m,relative_humidity_2m`;

    const [aqSettled, weatherSettled] = await Promise.allSettled([
      fetchFn(aqUrl, { signal: controller.signal }),
      fetchFn(weatherUrl, { signal: controller.signal }),
    ]);

    if (aqSettled.status !== 'fulfilled' || !aqSettled.value.ok) {
      return buildDeterministicFallback(trimmedCity);
    }

    const aqJson: unknown = await aqSettled.value.json();
    const aqParsed = AirQualityResponseSchema.safeParse(aqJson);
    if (!aqParsed.success) {
      return buildDeterministicFallback(trimmedCity);
    }

    const pm25 = round1(aqParsed.data.current.pm2_5);
    const rawUsAqi = aqParsed.data.current.us_aqi;
    const aqi =
      typeof rawUsAqi === 'number' && Number.isFinite(rawUsAqi)
        ? Math.round(rawUsAqi)
        : aqiFromPm25(pm25);

    let tempC: number | undefined;
    let humidityPct: number | undefined;

    if (weatherSettled.status === 'fulfilled' && weatherSettled.value.ok) {
      try {
        const weatherJson: unknown = await weatherSettled.value.json();
        const weatherParsed = WeatherResponseSchema.safeParse(weatherJson);
        if (weatherParsed.success) {
          if (weatherParsed.data.current.temperature_2m !== undefined) {
            tempC = round1(weatherParsed.data.current.temperature_2m);
          }
          if (weatherParsed.data.current.relative_humidity_2m !== undefined) {
            humidityPct = Math.round(
              weatherParsed.data.current.relative_humidity_2m,
            );
          }
        }
      } catch {
        // Ignore optional weather parse failure when AQ succeeded
      }
    }

    return {
      source: 'live',
      city: resolvedCity,
      pm25,
      aqi,
      ...(tempC !== undefined ? { tempC } : {}),
      ...(humidityPct !== undefined ? { humidityPct } : {}),
      note: `Live Open-Meteo observation for ${resolvedCity} (${pm25} µg/m³ PM2.5, AQI ${aqi}).`,
    };
  } catch {
    return buildDeterministicFallback(trimmedCity);
  } finally {
    clearTimeout(timer);
  }
}
