# Winter Smog Companion

A full-stack civic air quality and environmental health assistant that helps households and neighborhood hubs navigate winter temperature inversions, reduce inhaled PM2.5 exposure, and cut household emissions.

---

## 1. Chosen Vertical

**Civic Air Quality & Environmental Health** — *Winter Smog Companion* (`winter-smog-companion`).

Winter smog episodes are driven by cold-air boundary-layer inversions that trap fine particulate matter (PM2.5) from traffic, residential solid-fuel heating, industrial plumes, and regional biomass haze near ground level. Instead of showing generic AQI numbers, Winter Smog Companion models a household's actual exposure pathways—housing envelope, indoor combustion, commute mode, schedule flexibility, health sensitivity, and budget—and pairs personal protective actions with neighborhood-scale community playbooks.

---

## 2. Approach and Logic

### EPA PM2.5-to-AQI Breakpoints
- Implemented in [`aqiFromPm25`](src/shared/exposureEngine.ts) using standard US EPA piecewise linear PM2.5-to-AQI breakpoints (`0–12.0` → `0–50`, `12.1–35.4` → `51–100`, up to `350.5–500.4` → `401–500`, with linear extrapolation above `500.4` capped at `999`).

### 24-Hour Boundary-Layer Inversion Dispersion Curve
- Implemented in [`computeHourlyDispersionCurve`](src/shared/exposureEngine.ts) and [`deriveExposureWindows`](src/shared/exposureEngine.ts).
- Shapes a normalized 24-hour outdoor PM2.5 curve around the location's daily mean PM2.5 using:
  - **Inversion pattern** (`nocturnal_morning`, `persistent_basin`, or `mild_stagnant`) modeled with circular Gaussian lobes.
  - **Dominant smog source diurnal signature** (`traffic_nox`, `solid_fuel_wood_coal`, `regional_haze_biomass`, `mixed_industrial`).
  - **Cold-air nocturnal stability** (`tempC < 5`) and **high-humidity hygroscopic aerosol swelling** (`humidityPct > 70` overnight/morning).
- Derives the cleanest 3-hour **Best Outdoor Window** and highest-risk 3-hour **Peak Risk Window** from the 24-hour curve.

### Household Exposure & Emissions Model
- Defined by `HouseholdProfile` and `LocationContext` in [`src/shared/types.ts`](src/shared/types.ts) and evaluated in [`src/shared/exposureEngine.ts`](src/shared/exposureEngine.ts).
- Models:
  - **Indoor/outdoor mass balance** based on `housingType` (`apartment_highrise`, `older_leaky_house`, `modern_sealed_home`, `ground_floor_roadside`), `filtration` (`none`, `single_hepa`, `diy_box_fan`, `central_merv13`), `cookingFuel`, `kitchenExhaust`, and `heatingFuel`.
  - **Daily inhaled PM2.5 dose (µg/day)** across sleep, indoor home, commute (`commuteMode`, `commuteKmOneWay`), and outdoor errands, adjusted for `scheduleFlexibility` and selected actions.
  - **Household emissions** (`householdPm25GramsDay` and `householdCo2eKgDay`) and per-action avoided PM2.5 / CO₂e deltas.

### Deterministic Multi-Factor Reasoning (`clean-room-multi-factor-v1`)
- Implemented in [`src/server/services/guidanceEngine.ts`](src/server/services/guidanceEngine.ts).
- Synthesizes a `SituationBrief` (headline, diagnosis, best/peak windows, primary drivers), ranked `RecommendationItem` cards across three categories (`low_emission_routine`, `indoor_air_hack`, `sustainable_alternative`), and context-aware Q&A responses for the Assistant Drawer without requiring an external LLM key.

### Optional Zod-Validated LLM Enrichment
- Implemented in [`src/server/services/llmAdapter.ts`](src/server/services/llmAdapter.ts).
- Supports **Gemini** (`GEMINI_API_KEY`, default `gemini-2.5-flash`), **OpenAI** (`OPENAI_API_KEY`, optional `OPENAI_BASE_URL`, default `gpt-4o-mini`), and **Ollama** (`OLLAMA_BASE_URL`, default `llama3.2`).
- Responses are strictly validated with Zod (`LlmGuidanceEnrichmentSchema`, `LlmAssistantEnrichmentSchema`) under a bounded timeout (`5500ms` default). Any missing configuration, timeout, HTTP error, or validation failure cleanly falls back to `local-reasoning` (`clean-room-multi-factor-v1`). Set `WINTER_SMOG_DISABLE_LLM=true` to force local reasoning.

---

## 3. How the Solution Works

### Architecture
- `src/shared/` — Domain contracts (`types.ts`), Zod request/record schemas (`schemas.ts`), curated winter city presets (`presets.ts`), exposure/AQI engine (`exposureEngine.ts`), and community hub impact engine (`communityEngine.ts`).
- `src/server/` — Express 5 API server (`index.ts`), guidance synthesis (`services/guidanceEngine.ts`), optional LLM enrichment (`services/llmAdapter.ts`), live/fallback AQI lookup (`services/aqiLookup.ts`), and atomic JSON persistence (`services/store.ts`).
- `src/client/` — React 19 + Vite SPA (`App.tsx`, `context/GuidanceContext.tsx`, workspace components in `components/`, geometry/storage/hydration utilities in `lib/`).
- `api/index.ts` & `vercel.json` — Serverless Express entrypoint and SPA/API rewrite configuration for Vercel deployment.

### API Routes
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service health check (`{ ok: true, service: "winter-smog-companion" }`) |
| `POST` | `/api/guidance` | Computes 24h curve, baseline/after exposure, situation brief, and recommendations |
| `POST` | `/api/assistant` | Answers household/smog questions grounded in current location, profile, and active actions |
| `GET` | `/api/aqi/lookup` | Queries live Open-Meteo geocoding, PM2.5, and weather with deterministic fallback |
| `GET` | `/api/community/hubs` | Lists community clean-air hubs enriched with calculated `impactSummary` |
| `POST` | `/api/community/hubs` | Creates and persists a new community clean-air hub |
| `POST` | `/api/plans` | Saves a shareable household action plan with an evaluated `summarySnapshot` |
| `GET` | `/api/plans/:id` | Retrieves a saved plan by ID for `/plan/:id` hydration |

### Atomic JSON Store
- [`src/server/services/store.ts`](src/server/services/store.ts) uses an in-process per-path promise mutex, writes to a unique `.tmp` file, calls `fsync`, and atomically renames over the target store file with retry handling for transient Windows filesystem locks (`EPERM`/`EBUSY`/`EACCES`).
- Defaults to `data/store.json` locally, `/tmp/winter-smog-store.json` when `VERCEL` is set, or `STORE_PATH` if explicitly configured. On first read, it seeds `SEEDED_COMMUNITY_HUBS` if the store file does not yet exist.

### Live / Fallback AQI Lookup
- [`src/server/services/aqiLookup.ts`](src/server/services/aqiLookup.ts) validates `city`, optional `lat`, and optional `lon` via `AqiLookupQuerySchema`, queries Open-Meteo Geocoding, Air Quality (`pm2_5`, `us_aqi`), and Weather (`temperature_2m`, `relative_humidity_2m`) APIs with a `2500ms` timeout, and falls back to curated winter city baselines or a deterministic FNV-1a city hash when offline or unavailable.

### Accessibility Features
- Skip-to-main-content link (`#main-content`) in [`src/client/App.tsx`](src/client/App.tsx).
- Live status and error announcements using `role="status"`, `role="alert"`, and `aria-live="polite"`.
- Semantic landmarks, labeled form controls, and keyboard-accessible drawers/modals.

### Local Development, Testing, and Build
```bash
# Install dependencies
npm install

# Run API server + Vite dev server concurrently
npm run dev

# Typecheck client and server TypeScript configs
npm run typecheck

# Run unit and integration tests (Vitest)
npm test

# Build client (dist/client) and server (dist/server)
npm run build

# Run full Playwright E2E suite against an already-running server (http://localhost:3000)
node tests/e2e-suite/run-e2e.mjs

# Or build and auto-start/stop the production server for the E2E suite
npm run build
E2E_AUTO_START=1 node tests/e2e-suite/run-e2e.mjs

# Start production server after build
npm start
```

---

## 4. Assumptions Made

1. **EPA PM2.5 Breakpoints**: Ambient severity and AQI conversions assume standard US EPA PM2.5 piecewise linear breakpoints; other pollutants (O₃, SO₂, CO) are not modeled independently.
2. **Steady-State Indoor Mass Balance**: Indoor PM2.5 and inhaled dose estimates use a steady-state infiltration, ventilation, and filtration model parameterized by housing type, cooking/heating fuel, kitchen exhaust, and filtration tier rather than a multi-zone CFD simulation.
3. **Live Telemetry & Offline Fallback**: `/api/aqi/lookup` relies on Open-Meteo public endpoints when online; when offline, rate-limited, or timed out, it deterministically falls back to curated winter city baselines or an FNV-1a hash so the assistant remains functional without external network access.
4. **Serverless Persistence**: On Vercel (`VERCEL` environment variable set), the JSON store writes to `/tmp/winter-smog-store.json`, which is ephemeral across cold starts; durable multi-instance persistence would require an external database or object store.
5. **Advisory Scope**: Guidance and inhaled-dose estimates are educational and planning-oriented, not medical advice.
