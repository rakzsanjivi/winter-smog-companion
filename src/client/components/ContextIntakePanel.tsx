import { useRef, type FormEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { DEMO_PERSONAS, LOCATION_PRESETS } from '../../shared/presets.js';
import type {
  BudgetTier,
  CommuteMode,
  CookingFuel,
  DominantSmogSource,
  FiltrationType,
  HealthSensitivity,
  HeatingFuel,
  HousingType,
  InversionPattern,
  KitchenExhaust,
  ScheduleFlexibility,
} from '../../shared/types.js';
import { useGuidance } from '../context/GuidanceContext.js';

const FIELD_FOCUS_ORDER = [
  'location.city',
  'location.neighborhood',
  'location.pm25',
  'location.aqi',
  'location.tempC',
  'location.humidityPct',
  'location.dominantSource',
  'location.inversionPattern',
  'household.householdSize',
  'household.sensitivity',
  'household.commuteMode',
  'household.commuteKmOneWay',
  'household.scheduleFlexibility',
  'household.heatingFuel',
  'household.cookingFuel',
  'household.kitchenExhaust',
  'household.housingType',
  'household.filtration',
  'household.budgetTier',
  'household.customNotes',
] as const;

function numberInputValue(val: number): string {
  return Number.isFinite(val) ? String(val) : '';
}

function parseNumericInput(raw: string): number {
  if (raw.trim() === '') return Number.NaN;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function ContextIntakePanel() {
  const { state, actions, meta } = useGuidance();
  const { draftLocation, draftHousehold, activePersonaId } = state;
  const { fieldErrors, isLoadingGuidance, isFetchingAqi, aqiNotice, guidanceError } =
    meta;

  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});

  const registerRef =
    (path: string) =>
    (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null) => {
      fieldRefs.current[path] = el;
    };

  const focusFirstInvalid = (errors: Record<string, string>) => {
    const firstKey =
      FIELD_FOCUS_ORDER.find((key) => key in errors) ?? Object.keys(errors)[0];
    if (!firstKey) return;
    const target = fieldRefs.current[firstKey];
    if (target) {
      target.focus();
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const ok = await actions.submitContext();
    if (!ok) {
      requestAnimationFrame(() => {
        // Re-read client validation or wait for latest state via ref check
        const invalidEl = FIELD_FOCUS_ORDER.map((k) => fieldRefs.current[k]).find(
          (el) => el?.getAttribute('aria-invalid') === 'true',
        );
        if (invalidEl) {
          invalidEl.focus();
        } else {
          focusFirstInvalid(fieldErrors);
        }
      });
    }
  };

  const selectedPresetValue =
    draftLocation.sourceProvenance === 'curated' && draftLocation.id
      ? draftLocation.id
      : 'custom';

  const errorFor = (path: string): string | undefined => fieldErrors[path];

  return (
    <aside className="intake-panel" aria-labelledby="intake-heading">
      <h2 id="intake-heading" className="section-heading">
        Location and household context
      </h2>
      <p className="section-subheading">
        Switch a demo household or enter your local winter smog conditions.
      </p>

      <div
        className="persona-switcher"
        role="group"
        aria-label="Contrasting demo households"
      >
        {DEMO_PERSONAS.map((persona) => (
          <button
            key={persona.id}
            type="button"
            className="persona-btn"
            aria-pressed={activePersonaId === persona.id}
            onClick={() => void actions.selectDemoPersona(persona.id)}
          >
            <span className="persona-btn-name">{persona.shortLabel}</span>
            <span className="persona-btn-meta">{persona.tagline}</span>
          </button>
        ))}
      </div>

      <form className="intake-form" noValidate onSubmit={handleSubmit}>
        <fieldset className="intake-fieldset">
          <legend className="intake-legend">Location and air quality</legend>

          <div className="field-group">
            <label htmlFor="location-preset" className="field-label">
              Winter smog preset
            </label>
            <select
              id="location-preset"
              name="locationPreset"
              autoComplete="off"
              value={selectedPresetValue}
              onChange={(e) => {
                if (e.target.value !== 'custom') {
                  void actions.selectLocationPreset(e.target.value);
                }
              }}
            >
              {LOCATION_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
              {selectedPresetValue === 'custom' ? (
                <option value="custom">Custom or live location</option>
              ) : null}
            </select>
          </div>

          <div className="field-row-2">
            <div className="field-group">
              <label htmlFor="location-city" className="field-label">
                City
              </label>
              <input
                ref={registerRef('location.city')}
                id="location-city"
                name="location.city"
                type="text"
                autoComplete="off"
                placeholder="e.g., Lahore…"
                value={draftLocation.city}
                aria-invalid={errorFor('location.city') ? 'true' : undefined}
                aria-describedby={
                  errorFor('location.city') ? 'err-location-city' : undefined
                }
                onChange={(e) => actions.updateLocationField('city', e.target.value)}
              />
              {errorFor('location.city') ? (
                <p id="err-location-city" className="field-error" role="alert">
                  {errorFor('location.city')}
                </p>
              ) : null}
            </div>

            <div className="field-group">
              <label htmlFor="location-neighborhood" className="field-label">
                Neighborhood or corridor
              </label>
              <input
                ref={registerRef('location.neighborhood')}
                id="location-neighborhood"
                name="location.neighborhood"
                type="text"
                autoComplete="off"
                placeholder="e.g., Central Valley…"
                value={draftLocation.neighborhood}
                aria-invalid={errorFor('location.neighborhood') ? 'true' : undefined}
                aria-describedby={
                  errorFor('location.neighborhood')
                    ? 'err-location-neighborhood'
                    : undefined
                }
                onChange={(e) =>
                  actions.updateLocationField('neighborhood', e.target.value)
                }
              />
              {errorFor('location.neighborhood') ? (
                <p id="err-location-neighborhood" className="field-error" role="alert">
                  {errorFor('location.neighborhood')}
                </p>
              ) : null}
            </div>
          </div>

          <div className="live-aqi-row">
            <button
              type="button"
              className="btn btn-subtle"
              disabled={isFetchingAqi}
              onClick={() => void actions.fetchLiveAqi()}
            >
              <RefreshCw size={15} aria-hidden="true" />
              <span>
                {isFetchingAqi ? 'Fetching live AQI…' : 'Fetch Live Local AQI'}
              </span>
            </button>
            <span className="field-hint" aria-live="polite">
              {aqiNotice ? aqiNotice.note : 'Uses Open-Meteo with offline fallback.'}
            </span>
          </div>

          <div className="field-row-2">
            <div className="field-group">
              <label htmlFor="location-pm25" className="field-label">
                Outdoor PM2.5 (µg/m³)
              </label>
              <input
                ref={registerRef('location.pm25')}
                id="location-pm25"
                name="location.pm25"
                type="number"
                inputMode="decimal"
                autoComplete="off"
                min={0}
                max={1500}
                step="0.1"
                value={numberInputValue(draftLocation.pm25)}
                aria-invalid={errorFor('location.pm25') ? 'true' : undefined}
                aria-describedby={
                  errorFor('location.pm25') ? 'err-location-pm25' : undefined
                }
                onChange={(e) =>
                  actions.updateLocationField('pm25', parseNumericInput(e.target.value))
                }
              />
              {errorFor('location.pm25') ? (
                <p id="err-location-pm25" className="field-error" role="alert">
                  {errorFor('location.pm25')}
                </p>
              ) : null}
            </div>

            <div className="field-group">
              <label htmlFor="location-aqi" className="field-label">
                US AQI
              </label>
              <input
                ref={registerRef('location.aqi')}
                id="location-aqi"
                name="location.aqi"
                type="number"
                inputMode="numeric"
                autoComplete="off"
                min={0}
                max={999}
                step="1"
                value={numberInputValue(draftLocation.aqi)}
                aria-invalid={errorFor('location.aqi') ? 'true' : undefined}
                aria-describedby={
                  errorFor('location.aqi') ? 'err-location-aqi' : undefined
                }
                onChange={(e) =>
                  actions.updateLocationField('aqi', parseNumericInput(e.target.value))
                }
              />
              {errorFor('location.aqi') ? (
                <p id="err-location-aqi" className="field-error" role="alert">
                  {errorFor('location.aqi')}
                </p>
              ) : null}
            </div>
          </div>

          <div className="field-row-2">
            <div className="field-group">
              <label htmlFor="location-tempC" className="field-label">
                Temperature (°C)
              </label>
              <input
                ref={registerRef('location.tempC')}
                id="location-tempC"
                name="location.tempC"
                type="number"
                inputMode="decimal"
                autoComplete="off"
                min={-50}
                max={55}
                step="0.5"
                value={numberInputValue(draftLocation.tempC)}
                aria-invalid={errorFor('location.tempC') ? 'true' : undefined}
                aria-describedby={
                  errorFor('location.tempC') ? 'err-location-tempC' : undefined
                }
                onChange={(e) =>
                  actions.updateLocationField('tempC', parseNumericInput(e.target.value))
                }
              />
              {errorFor('location.tempC') ? (
                <p id="err-location-tempC" className="field-error" role="alert">
                  {errorFor('location.tempC')}
                </p>
              ) : null}
            </div>

            <div className="field-group">
              <label htmlFor="location-humidityPct" className="field-label">
                Humidity (%)
              </label>
              <input
                ref={registerRef('location.humidityPct')}
                id="location-humidityPct"
                name="location.humidityPct"
                type="number"
                inputMode="numeric"
                autoComplete="off"
                min={0}
                max={100}
                step="1"
                value={numberInputValue(draftLocation.humidityPct)}
                aria-invalid={errorFor('location.humidityPct') ? 'true' : undefined}
                aria-describedby={
                  errorFor('location.humidityPct')
                    ? 'err-location-humidityPct'
                    : undefined
                }
                onChange={(e) =>
                  actions.updateLocationField(
                    'humidityPct',
                    parseNumericInput(e.target.value),
                  )
                }
              />
              {errorFor('location.humidityPct') ? (
                <p id="err-location-humidityPct" className="field-error" role="alert">
                  {errorFor('location.humidityPct')}
                </p>
              ) : null}
            </div>
          </div>

          <div className="field-group">
            <label htmlFor="location-dominantSource" className="field-label">
              Dominant pollution source
            </label>
            <select
              ref={registerRef('location.dominantSource')}
              id="location-dominantSource"
              name="location.dominantSource"
              autoComplete="off"
              value={draftLocation.dominantSource}
              onChange={(e) =>
                actions.updateLocationField(
                  'dominantSource',
                  e.target.value as DominantSmogSource,
                )
              }
            >
              <option value="regional_haze_biomass">
                Regional biomass haze and fog
              </option>
              <option value="traffic_nox">Urban traffic NOx and road exhaust</option>
              <option value="solid_fuel_wood_coal">
                Residential wood and coal heating
              </option>
              <option value="mixed_industrial">Mixed industrial and corridor haze</option>
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="location-inversionPattern" className="field-label">
              Inversion behavior
            </label>
            <select
              ref={registerRef('location.inversionPattern')}
              id="location-inversionPattern"
              name="location.inversionPattern"
              autoComplete="off"
              value={draftLocation.inversionPattern}
              onChange={(e) =>
                actions.updateLocationField(
                  'inversionPattern',
                  e.target.value as InversionPattern,
                )
              }
            >
              <option value="nocturnal_morning">
                Nocturnal and morning trap (clears midday)
              </option>
              <option value="persistent_basin">
                Persistent cold-pool basin lid
              </option>
              <option value="mild_stagnant">
                Mild stagnant rush-hour peaks
              </option>
            </select>
          </div>
        </fieldset>

        <fieldset className="intake-fieldset">
          <legend className="intake-legend">Household and health profile</legend>

          <div className="field-row-2">
            <div className="field-group">
              <label htmlFor="household-size" className="field-label">
                Household size
              </label>
              <input
                ref={registerRef('household.householdSize')}
                id="household-size"
                name="household.householdSize"
                type="number"
                inputMode="numeric"
                autoComplete="off"
                min={1}
                max={20}
                step="1"
                value={numberInputValue(draftHousehold.householdSize)}
                aria-invalid={errorFor('household.householdSize') ? 'true' : undefined}
                aria-describedby={
                  errorFor('household.householdSize')
                    ? 'err-household-size'
                    : undefined
                }
                onChange={(e) =>
                  actions.updateHouseholdField(
                    'householdSize',
                    parseNumericInput(e.target.value),
                  )
                }
              />
              {errorFor('household.householdSize') ? (
                <p id="err-household-size" className="field-error" role="alert">
                  {errorFor('household.householdSize')}
                </p>
              ) : null}
            </div>

            <div className="field-group">
              <label htmlFor="household-sensitivity" className="field-label">
                Health sensitivity
              </label>
              <select
                ref={registerRef('household.sensitivity')}
                id="household-sensitivity"
                name="household.sensitivity"
                autoComplete="off"
                value={draftHousehold.sensitivity}
                onChange={(e) =>
                  actions.updateHouseholdField(
                    'sensitivity',
                    e.target.value as HealthSensitivity,
                  )
                }
              >
                <option value="none">Standard adult sensitivity</option>
                <option value="asthma_copd">Asthma or COPD</option>
                <option value="cardiovascular_elderly">
                  Cardiovascular or older adult
                </option>
                <option value="pregnant">Pregnancy sensitivity</option>
              </select>
            </div>
          </div>

          <div className="checkbox-row">
            <label className="checkbox-label">
              <input
                type="checkbox"
                name="household.hasChildren"
                checked={draftHousehold.hasChildren}
                onChange={(e) =>
                  actions.updateHouseholdField('hasChildren', e.target.checked)
                }
              />
              <span>Children at home</span>
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                name="household.hasElderly"
                checked={draftHousehold.hasElderly}
                onChange={(e) =>
                  actions.updateHouseholdField('hasElderly', e.target.checked)
                }
              />
              <span>Older adults (65+)</span>
            </label>
          </div>
        </fieldset>

        <fieldset className="intake-fieldset">
          <legend className="intake-legend">Commute, building, and fuels</legend>

          <div className="field-row-2">
            <div className="field-group">
              <label htmlFor="household-commuteMode" className="field-label">
                Commute mode
              </label>
              <select
                ref={registerRef('household.commuteMode')}
                id="household-commuteMode"
                name="household.commuteMode"
                autoComplete="off"
                value={draftHousehold.commuteMode}
                onChange={(e) =>
                  actions.updateHouseholdField(
                    'commuteMode',
                    e.target.value as CommuteMode,
                  )
                }
              >
                <option value="car_solo">Solo petrol or diesel car</option>
                <option value="two_wheeler">Two-wheeler scooter or motorbike</option>
                <option value="diesel_bus">Diesel bus transit</option>
                <option value="electric_metro_rail">Electric metro or rail</option>
                <option value="walking_cycling">Walking or cycling</option>
                <option value="remote_wfh">Remote work from home</option>
              </select>
            </div>

            <div className="field-group">
              <label htmlFor="household-commuteKmOneWay" className="field-label">
                One-way km
              </label>
              <input
                ref={registerRef('household.commuteKmOneWay')}
                id="household-commuteKmOneWay"
                name="household.commuteKmOneWay"
                type="number"
                inputMode="decimal"
                autoComplete="off"
                min={0}
                max={200}
                step="0.5"
                value={numberInputValue(draftHousehold.commuteKmOneWay)}
                aria-invalid={
                  errorFor('household.commuteKmOneWay') ? 'true' : undefined
                }
                aria-describedby={
                  errorFor('household.commuteKmOneWay')
                    ? 'err-household-commuteKm'
                    : undefined
                }
                onChange={(e) =>
                  actions.updateHouseholdField(
                    'commuteKmOneWay',
                    parseNumericInput(e.target.value),
                  )
                }
              />
              {errorFor('household.commuteKmOneWay') ? (
                <p id="err-household-commuteKm" className="field-error" role="alert">
                  {errorFor('household.commuteKmOneWay')}
                </p>
              ) : null}
            </div>
          </div>

          <div className="field-row-2">
            <div className="field-group">
              <label htmlFor="household-scheduleFlexibility" className="field-label">
                Schedule flexibility
              </label>
              <select
                ref={registerRef('household.scheduleFlexibility')}
                id="household-scheduleFlexibility"
                name="household.scheduleFlexibility"
                autoComplete="off"
                value={draftHousehold.scheduleFlexibility}
                onChange={(e) =>
                  actions.updateHouseholdField(
                    'scheduleFlexibility',
                    e.target.value as ScheduleFlexibility,
                  )
                }
              >
                <option value="fixed_peak">Fixed peak hours</option>
                <option value="flexible_offpeak">Flexible off-peak hours</option>
                <option value="remote_capable">Remote-capable</option>
              </select>
            </div>

            <div className="field-group">
              <label htmlFor="household-budgetTier" className="field-label">
                Budget preference
              </label>
              <select
                ref={registerRef('household.budgetTier')}
                id="household-budgetTier"
                name="household.budgetTier"
                autoComplete="off"
                value={draftHousehold.budgetTier}
                onChange={(e) =>
                  actions.updateHouseholdField(
                    'budgetTier',
                    e.target.value as BudgetTier,
                  )
                }
              >
                <option value="zero_cost">Zero cost only</option>
                <option value="low_cost_diy">Low-cost DIY</option>
                <option value="moderate_upgrade">Moderate upgrade</option>
              </select>
            </div>
          </div>

          <div className="field-row-2">
            <div className="field-group">
              <label htmlFor="household-heatingFuel" className="field-label">
                Home heating
              </label>
              <select
                ref={registerRef('household.heatingFuel')}
                id="household-heatingFuel"
                name="household.heatingFuel"
                autoComplete="off"
                value={draftHousehold.heatingFuel}
                onChange={(e) =>
                  actions.updateHouseholdField(
                    'heatingFuel',
                    e.target.value as HeatingFuel,
                  )
                }
              >
                <option value="electric_heat_pump">Electric heat pump</option>
                <option value="piped_gas_central">Piped gas central</option>
                <option value="wood_fireplace_stove">Wood fireplace or stove</option>
                <option value="coal_kerosene_heater">Coal or kerosene heater</option>
                <option value="unheated_drafty">Unheated or space-drafty</option>
              </select>
            </div>

            <div className="field-group">
              <label htmlFor="household-cookingFuel" className="field-label">
                Cooking fuel
              </label>
              <select
                ref={registerRef('household.cookingFuel')}
                id="household-cookingFuel"
                name="household.cookingFuel"
                autoComplete="off"
                value={draftHousehold.cookingFuel}
                onChange={(e) =>
                  actions.updateHouseholdField(
                    'cookingFuel',
                    e.target.value as CookingFuel,
                  )
                }
              >
                <option value="induction_electric">Electric induction</option>
                <option value="piped_gas">Piped gas burner</option>
                <option value="lpg_cylinder">LPG cylinder stove</option>
                <option value="solid_biomass">Solid biomass or wood</option>
              </select>
            </div>
          </div>

          <div className="field-row-2">
            <div className="field-group">
              <label htmlFor="household-kitchenExhaust" className="field-label">
                Kitchen exhaust
              </label>
              <select
                ref={registerRef('household.kitchenExhaust')}
                id="household-kitchenExhaust"
                name="household.kitchenExhaust"
                autoComplete="off"
                value={draftHousehold.kitchenExhaust}
                onChange={(e) =>
                  actions.updateHouseholdField(
                    'kitchenExhaust',
                    e.target.value as KitchenExhaust,
                  )
                }
              >
                <option value="ducted_hood">Outdoor ducted hood</option>
                <option value="recirculating_fan">Recirculating hood fan</option>
                <option value="window_only">Window or cross-vent</option>
                <option value="none">No kitchen exhaust</option>
              </select>
            </div>

            <div className="field-group">
              <label htmlFor="household-housingType" className="field-label">
                Housing envelope
              </label>
              <select
                ref={registerRef('household.housingType')}
                id="household-housingType"
                name="household.housingType"
                autoComplete="off"
                value={draftHousehold.housingType}
                onChange={(e) =>
                  actions.updateHouseholdField(
                    'housingType',
                    e.target.value as HousingType,
                  )
                }
              >
                <option value="apartment_highrise">Upper-floor apartment</option>
                <option value="older_leaky_house">Older leaky house</option>
                <option value="modern_sealed_home">Modern sealed home</option>
                <option value="ground_floor_roadside">
                  Ground-floor roadside unit
                </option>
              </select>
            </div>
          </div>

          <div className="field-group">
            <label htmlFor="household-filtration" className="field-label">
              Current indoor filtration
            </label>
            <select
              ref={registerRef('household.filtration')}
              id="household-filtration"
              name="household.filtration"
              autoComplete="off"
              value={draftHousehold.filtration}
              onChange={(e) =>
                actions.updateHouseholdField(
                  'filtration',
                  e.target.value as FiltrationType,
                )
              }
            >
              <option value="none">No indoor filtration</option>
              <option value="diy_box_fan">DIY box-fan MERV-13 filter</option>
              <option value="single_hepa">Single portable HEPA unit</option>
              <option value="central_merv13">Central HVAC with MERV-13</option>
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="household-customNotes" className="field-label">
              Specific constraints or notes
            </label>
            <textarea
              ref={registerRef('household.customNotes')}
              id="household-customNotes"
              name="household.customNotes"
              autoComplete="off"
              maxLength={500}
              placeholder="e.g., School drop-off at 08:00 near arterial road…"
              value={draftHousehold.customNotes ?? ''}
              aria-invalid={errorFor('household.customNotes') ? 'true' : undefined}
              aria-describedby={
                errorFor('household.customNotes')
                  ? 'err-household-customNotes'
                  : 'hint-household-customNotes'
              }
              onChange={(e) =>
                actions.updateHouseholdField('customNotes', e.target.value)
              }
            />
            <span id="hint-household-customNotes" className="field-hint">
              {(draftHousehold.customNotes ?? '').length}/500 characters
            </span>
            {errorFor('household.customNotes') ? (
              <p id="err-household-customNotes" className="field-error" role="alert">
                {errorFor('household.customNotes')}
              </p>
            ) : null}
          </div>
        </fieldset>

        <div className="intake-actions">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={isLoadingGuidance}
            aria-busy={isLoadingGuidance}
          >
            {isLoadingGuidance ? 'Generating plan…' : 'Generate tailored plan'}
          </button>
          <div aria-live="polite" className="field-hint">
            {guidanceError ? (
              <span className="field-error" role="alert">
                {guidanceError}
              </span>
            ) : isLoadingGuidance ? (
              'Generating plan…'
            ) : (
              'Guidance updates exposure metrics and 24-hour timing.'
            )}
          </div>
        </div>
      </form>
    </aside>
  );
}
