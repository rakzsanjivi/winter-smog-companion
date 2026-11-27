import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  aqiFromPm25,
  evaluateGuidance,
} from '../../shared/exposureEngine.js';
import {
  getDemoPersonaById,
  getLocationPresetById,
} from '../../shared/presets.js';
import {
  HouseholdProfileSchema,
  LocationContextSchema,
} from '../../shared/schemas.js';
import type {
  ApiErrorResponse,
  AqiLookupResponse,
  AssistantMessage,
  AssistantResponse,
  ExposureAfterSelection,
  GuidanceResponse,
  HouseholdProfile,
  LocationContext,
  ProviderMeta,
  RecommendationCategory,
  SavedPlan,
} from '../../shared/types.js';
import {
  clearPersistedAssistantHistory,
  loadPersistedAssistantHistory,
  loadPersistedIntakeState,
  savePersistedAssistantHistory,
  savePersistedIntakeState,
} from '../lib/guidanceStorage.js';
import {
  applyLiveAqiToLocation,
  createDefaultLocation,
  sanitizeLocationForRequest,
  validateIntakeClient,
} from '../lib/locationUtils.js';
import { detectUrlPlanSource } from '../lib/planHydration.js';

export type ActiveView = 'assistant' | 'community';
export type CategoryFilter = 'all' | RecommendationCategory;

export interface PlanBannerState {
  kind: 'info' | 'error';
  message: string;
  planTitle?: string;
}

export interface AssistantThreadTurn extends AssistantMessage {
  id: string;
  impactHighlight?: AssistantResponse['impactHighlight'];
  followUpSuggestions?: string[];
  providerMeta?: ProviderMeta;
}

export interface GuidanceState {
  draftLocation: LocationContext;
  draftHousehold: HouseholdProfile;
  activePersonaId: string | null;
  committedLocation: LocationContext;
  committedHousehold: HouseholdProfile;
  guidance: GuidanceResponse;
  selectedActionIds: string[];
  effectiveAfterSelection: ExposureAfterSelection;
  categoryFilter: CategoryFilter;
  assistantMessages: AssistantThreadTurn[];
  includeAssistantHistory: boolean;
  activeView: ActiveView;
  isAssistantOpen: boolean;
  isShareModalOpen: boolean;
  planBanner: PlanBannerState | null;
}

export interface GuidanceActions {
  updateLocationField: <K extends keyof LocationContext>(
    field: K,
    value: LocationContext[K],
  ) => void;
  updateHouseholdField: <K extends keyof HouseholdProfile>(
    field: K,
    value: HouseholdProfile[K],
  ) => void;
  selectLocationPreset: (presetId: string) => Promise<void>;
  selectDemoPersona: (personaId: string) => Promise<void>;
  fetchLiveAqi: (cityOverride?: string) => Promise<void>;
  submitContext: () => Promise<boolean>;
  toggleAction: (actionId: string) => Promise<void>;
  selectTopThreeRecommendations: () => Promise<void>;
  clearAllRecommendations: () => Promise<void>;
  setCategoryFilter: (filter: CategoryFilter) => void;
  askAssistant: (question: string) => Promise<void>;
  setIncludeAssistantHistory: (include: boolean) => void;
  clearAssistantHistory: () => void;
  setActiveView: (view: ActiveView) => void;
  setAssistantOpen: (open: boolean) => void;
  setShareModalOpen: (open: boolean) => void;
  dismissPlanBanner: () => void;
  resetToDefaultPlan: () => Promise<void>;
  clearFieldError: (fieldPath: string) => void;
}

export interface GuidanceMeta {
  isLoadingGuidance: boolean;
  isReconcilingToggle: boolean;
  isFetchingAqi: boolean;
  isAskingAssistant: boolean;
  isHydratingPlan: boolean;
  guidanceError: string | null;
  aqiNotice: { source: 'live' | 'preset-fallback'; note: string } | null;
  assistantError: string | null;
  fieldErrors: Record<string, string>;
  lastSyncedAt: string | null;
}

export interface GuidanceContextValue {
  state: GuidanceState;
  actions: GuidanceActions;
  meta: GuidanceMeta;
}

const GuidanceContext = createContext<GuidanceContextValue | null>(null);

function buildInitialGuidanceResponse(
  location: LocationContext,
  household: HouseholdProfile,
  selectedActionIds?: string[],
): GuidanceResponse {
  const evaluated = evaluateGuidance(location, household, selectedActionIds);
  const topDriver =
    location.dominantSource === 'traffic_nox'
      ? 'Corridor traffic NOx and fine exhaust'
      : location.dominantSource === 'solid_fuel_wood_coal'
        ? 'Residential wood and solid-fuel heating smoke'
        : location.dominantSource === 'mixed_industrial'
          ? 'Mixed industrial and urban basin stagnation'
          : 'Regional biomass haze trapped under thermal inversion';

  return {
    situationBrief: {
      headline: `${location.city} winter smog dispatch (${Math.round(location.pm25)} µg/m³ PM2.5)`,
      diagnosis: `Outdoor PM2.5 averages ${Math.round(location.pm25)} µg/m³ in ${location.neighborhood}. Indoor air is estimated at ${evaluated.baseline.indoorPm25UgM3} µg/m³ for your ${household.householdSize}-person household before protective actions.`,
      bestOutdoorWindow: evaluated.bestOutdoorWindow,
      peakRiskWindow: evaluated.peakRiskWindow,
      primaryDrivers: [
        topDriver,
        `Inversion regime: ${location.inversionPattern.replaceAll('_', ' ')}`,
      ],
    },
    hourlyCurve: evaluated.hourlyCurve,
    baseline: evaluated.baseline,
    afterSelection: evaluated.afterSelection,
    recommendations: evaluated.recommendations,
    selectedActionIds: evaluated.selectedActionIds,
    providerMeta: {
      engine: 'local-reasoning',
      generatedAt: '1970-01-01T00:00:00.000Z',
    },
  };
}

function cleanHouseholdForApi(household: HouseholdProfile): HouseholdProfile {
  const notes = household.customNotes?.trim();
  if (!notes) {
    const { customNotes: _omitted, ...rest } = household;
    return rest;
  }
  return {
    ...household,
    customNotes: notes,
  };
}

function sameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((id) => setB.has(id));
}

export interface GuidanceProviderProps {
  children?: ReactNode;
  initialLocation?: LocationContext;
  initialHousehold?: HouseholdProfile;
  initialPersonaId?: string | null;
  initialSelectedActionIds?: string[];
  skipInitialFetch?: boolean;
}

export function GuidanceProvider({
  children,
  initialLocation,
  initialHousehold,
  initialPersonaId,
  initialSelectedActionIds,
  skipInitialFetch = false,
}: GuidanceProviderProps) {
  const initialRef = useRef<{
    intake: ReturnType<typeof loadPersistedIntakeState>;
    guidance: GuidanceResponse;
    assistantTurns: AssistantThreadTurn[];
  } | null>(null);

  if (initialRef.current === null) {
    const persisted = loadPersistedIntakeState();
    const loc = initialLocation ?? persisted.location;
    const hh = initialHousehold ?? persisted.household;
    const actionIds = initialSelectedActionIds ?? persisted.selectedActionIds;
    const seedGuidance = buildInitialGuidanceResponse(loc, hh, actionIds);
    const storedHistory = loadPersistedAssistantHistory();

    initialRef.current = {
      intake: {
        v: 1,
        location: loc,
        household: hh,
        selectedActionIds: seedGuidance.selectedActionIds,
        activePersonaId:
          initialPersonaId !== undefined
            ? initialPersonaId
            : (persisted.activePersonaId ?? null),
      },
      guidance: seedGuidance,
      assistantTurns: storedHistory.map((msg, idx) => ({
        ...msg,
        id: `stored-${idx}`,
      })),
    };
  }

  const seed = initialRef.current;

  const [draftLocation, setDraftLocation] = useState<LocationContext>(
    () => seed.intake.location,
  );
  const [draftHousehold, setDraftHousehold] = useState<HouseholdProfile>(
    () => seed.intake.household,
  );
  const [activePersonaId, setActivePersonaId] = useState<string | null>(
    () => seed.intake.activePersonaId ?? null,
  );

  const [committedLocation, setCommittedLocation] = useState<LocationContext>(
    () => seed.intake.location,
  );
  const [committedHousehold, setCommittedHousehold] = useState<HouseholdProfile>(
    () => seed.intake.household,
  );
  const [guidance, setGuidance] = useState<GuidanceResponse>(() => seed.guidance);
  const [selectedActionIds, setSelectedActionIds] = useState<string[]>(
    () => seed.guidance.selectedActionIds,
  );

  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [assistantMessages, setAssistantMessages] = useState<AssistantThreadTurn[]>(
    () => seed.assistantTurns,
  );
  const [includeAssistantHistory, setIncludeAssistantHistory] = useState<boolean>(true);
  const [activeView, setActiveView] = useState<ActiveView>('assistant');
  const [isAssistantOpen, setAssistantOpen] = useState<boolean>(false);
  const [isShareModalOpen, setShareModalOpen] = useState<boolean>(false);
  const [planBanner, setPlanBanner] = useState<PlanBannerState | null>(null);

  const [isLoadingGuidance, setIsLoadingGuidance] = useState<boolean>(false);
  const [isReconcilingToggle, setIsReconcilingToggle] = useState<boolean>(false);
  const [isFetchingAqi, setIsFetchingAqi] = useState<boolean>(false);
  const [isAskingAssistant, setIsAskingAssistant] = useState<boolean>(false);
  const [isHydratingPlan, setIsHydratingPlan] = useState<boolean>(false);
  const [guidanceError, setGuidanceError] = useState<string | null>(null);
  const [aqiNotice, setAqiNotice] = useState<{
    source: 'live' | 'preset-fallback';
    note: string;
  } | null>(null);
  const [assistantError, setAssistantError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const guidanceReqRef = useRef<{ id: number; controller: AbortController | null }>({
    id: 0,
    controller: null,
  });
  const assistantReqRef = useRef<{ id: number; controller: AbortController | null }>({
    id: 0,
    controller: null,
  });
  const aqiReqRef = useRef<{ id: number; controller: AbortController | null }>({
    id: 0,
    controller: null,
  });

  // Derived optimistic What-If metrics computed during render (no effect waterfalls)
  const effectiveAfterSelection = useMemo<ExposureAfterSelection>(() => {
    if (sameIdSet(selectedActionIds, guidance.selectedActionIds)) {
      return guidance.afterSelection;
    }
    return evaluateGuidance(
      committedLocation,
      committedHousehold,
      selectedActionIds,
    ).afterSelection;
  }, [committedLocation, committedHousehold, selectedActionIds, guidance]);

  const fetchGuidance = useCallback(
    async (
      loc: LocationContext,
      hh: HouseholdProfile,
      actionIds: string[] | undefined,
      options?: { isToggle?: boolean; personaId?: string | null; persist?: boolean },
    ): Promise<boolean> => {
      const sanitizedLoc = sanitizeLocationForRequest(loc);
      const cleanedHh = cleanHouseholdForApi(hh);
      const reqId = guidanceReqRef.current.id + 1;
      guidanceReqRef.current.id = reqId;
      guidanceReqRef.current.controller?.abort();
      const controller = new AbortController();
      guidanceReqRef.current.controller = controller;

      if (options?.isToggle) {
        setIsReconcilingToggle(true);
      } else {
        setIsLoadingGuidance(true);
      }
      setGuidanceError(null);

      try {
        const body: Record<string, unknown> = {
          location: sanitizedLoc,
          household: cleanedHh,
        };
        if (actionIds !== undefined) {
          body.selectedActionIds = actionIds;
        }

        const res = await fetch('/api/guidance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (reqId !== guidanceReqRef.current.id) {
          return false;
        }

        if (!res.ok) {
          let errData: ApiErrorResponse | null = null;
          try {
            errData = (await res.json()) as ApiErrorResponse;
          } catch {
            errData = null;
          }
          if (res.status === 400 && errData?.fieldErrors) {
            setFieldErrors(errData.fieldErrors);
          }
          setGuidanceError(
            errData?.error ?? `Unable to update guidance (status ${res.status}).`,
          );
          return false;
        }

        const data = (await res.json()) as GuidanceResponse;
        if (reqId !== guidanceReqRef.current.id) {
          return false;
        }

        setFieldErrors({});
        setCommittedLocation(sanitizedLoc);
        setCommittedHousehold(cleanedHh);
        setGuidance(data);
        setSelectedActionIds(data.selectedActionIds);
        setLastSyncedAt(data.providerMeta.generatedAt);

        if (options?.persist !== false) {
          savePersistedIntakeState({
            location: sanitizedLoc,
            household: cleanedHh,
            selectedActionIds: data.selectedActionIds,
            activePersonaId:
              options?.personaId !== undefined ? options.personaId : activePersonaId,
          });
        }
        return true;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return false;
        }
        if (reqId === guidanceReqRef.current.id) {
          setGuidanceError(
            'Unable to reach the guidance server. Local physics estimates remain active.',
          );
        }
        return false;
      } finally {
        if (reqId === guidanceReqRef.current.id) {
          setIsLoadingGuidance(false);
          setIsReconcilingToggle(false);
        }
      }
    },
    [activePersonaId],
  );

  // Initial boot: URL ?plan= / /plan/:id precedence > localStorage > default
  useEffect(() => {
    if (skipInitialFetch) {
      return;
    }

    const controller = new AbortController();
    const urlSource = detectUrlPlanSource(
      window.location.search,
      window.location.pathname,
    );

    const runBoot = async () => {
      if (urlSource.kind === 'query') {
        if (urlSource.decoded.ok) {
          const { title, location, household, selectedActionIds: planIds } =
            urlSource.decoded.data;
          const sanitized = sanitizeLocationForRequest(location);
          setDraftLocation(sanitized);
          setDraftHousehold(household);
          setCommittedLocation(sanitized);
          setCommittedHousehold(household);
          setActivePersonaId(null);
          setSelectedActionIds(planIds);
          setGuidance(buildInitialGuidanceResponse(sanitized, household, planIds));
          setPlanBanner({
            kind: 'info',
            message: `Loaded shared plan: ${title}`,
            planTitle: title,
          });
          await fetchGuidance(sanitized, household, planIds, {
            personaId: null,
            persist: false,
          });
          return;
        }

        setPlanBanner({
          kind: 'error',
          message: urlSource.decoded.error,
        });
        await fetchGuidance(seed.intake.location, seed.intake.household, seed.intake.selectedActionIds, {
          persist: false,
        });
        return;
      }

      if (urlSource.kind === 'server-id') {
        setIsHydratingPlan(true);
        try {
          const res = await fetch(
            `/api/plans/${encodeURIComponent(urlSource.id)}`,
            { signal: controller.signal },
          );
          if (!res.ok) {
            setPlanBanner({
              kind: 'error',
              message: `Shared plan "${urlSource.id}" was not found. Showing local guidance instead.`,
            });
          } else {
            const payload = (await res.json()) as { plan?: SavedPlan };
            const plan = payload?.plan;
            const locParsed = LocationContextSchema.safeParse(plan?.location);
            const hhParsed = HouseholdProfileSchema.safeParse(plan?.household);
            if (!plan || !locParsed.success || !hhParsed.success) {
              setPlanBanner({
                kind: 'error',
                message: `Shared plan "${urlSource.id}" has an invalid format. Showing local guidance instead.`,
              });
            } else {
              const sanitized = sanitizeLocationForRequest(locParsed.data);
              const safeActionIds = Array.isArray(plan.selectedActionIds)
                ? plan.selectedActionIds.filter(
                    (id): id is string => typeof id === 'string' && id.trim().length > 0,
                  )
                : [];
              const safeTitle =
                typeof plan.title === 'string' && plan.title.trim().length > 0
                  ? plan.title.trim()
                  : `${sanitized.city} Winter Smog Plan`;
              setDraftLocation(sanitized);
              setDraftHousehold(hhParsed.data);
              setCommittedLocation(sanitized);
              setCommittedHousehold(hhParsed.data);
              setActivePersonaId(null);
              setSelectedActionIds(safeActionIds);
              setGuidance(
                buildInitialGuidanceResponse(
                  sanitized,
                  hhParsed.data,
                  safeActionIds,
                ),
              );
              setPlanBanner({
                kind: 'info',
                message: `Loaded shared plan: ${safeTitle}`,
                planTitle: safeTitle,
              });
              setIsHydratingPlan(false);
              await fetchGuidance(sanitized, hhParsed.data, safeActionIds, {
                personaId: null,
                persist: false,
              });
              return;
            }
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          setPlanBanner({
            kind: 'error',
            message: `Unable to load shared plan "${urlSource.id}". Showing local guidance instead.`,
          });
        } finally {
          setIsHydratingPlan(false);
        }
      }

      await fetchGuidance(
        seed.intake.location,
        seed.intake.household,
        seed.intake.selectedActionIds,
        { persist: false },
      );
    };

    void runBoot();

    return () => {
      controller.abort();
      guidanceReqRef.current.controller?.abort();
      assistantReqRef.current.controller?.abort();
      aqiReqRef.current.controller?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearFieldError = useCallback((fieldPath: string) => {
    setFieldErrors((prev) => {
      if (!(fieldPath in prev)) return prev;
      const next = { ...prev };
      delete next[fieldPath];
      return next;
    });
  }, []);

  const updateLocationField = useCallback(
    <K extends keyof LocationContext>(field: K, value: LocationContext[K]) => {
      setDraftLocation((prev) => {
        const { id: _omitted, ...rest } = prev;
        const next: LocationContext = {
          ...rest,
          [field]: value,
          sourceProvenance: 'custom',
        };
        if (
          field === 'pm25' &&
          typeof value === 'number' &&
          Number.isFinite(value) &&
          value >= 0 &&
          value <= 1500
        ) {
          next.aqi = aqiFromPm25(value);
        }
        return next;
      });
      clearFieldError(`location.${String(field)}`);
      if (field === 'pm25') {
        clearFieldError('location.aqi');
      }
      setAqiNotice(null);
    },
    [clearFieldError],
  );

  const updateHouseholdField = useCallback(
    <K extends keyof HouseholdProfile>(field: K, value: HouseholdProfile[K]) => {
      setActivePersonaId(null);
      setDraftHousehold((prev) => ({
        ...prev,
        [field]: value,
      }));
      clearFieldError(`household.${String(field)}`);
    },
    [clearFieldError],
  );

  const selectLocationPreset = useCallback(
    async (presetId: string) => {
      const preset = getLocationPresetById(presetId);
      if (!preset) return;
      const {
        label: _label,
        regionTag: _regionTag,
        winterContextNote: _note,
        ...loc
      } = preset;
      setDraftLocation(loc);
      setFieldErrors({});
      setAqiNotice(null);
      await fetchGuidance(loc, draftHousehold, undefined, {
        personaId: activePersonaId,
      });
    },
    [activePersonaId, draftHousehold, fetchGuidance],
  );

  const selectDemoPersona = useCallback(
    async (personaId: string) => {
      const persona = getDemoPersonaById(personaId);
      if (!persona) return;
      const preset = getLocationPresetById(persona.recommendedLocationId);
      const nextLoc: LocationContext = preset
        ? (() => {
            const {
              label: _label,
              regionTag: _regionTag,
              winterContextNote: _note,
              ...loc
            } = preset;
            return loc;
          })()
        : draftLocation;

      const nextHousehold: HouseholdProfile = { ...persona.profile };
      setActivePersonaId(persona.id);
      setDraftLocation(nextLoc);
      setDraftHousehold(nextHousehold);
      setFieldErrors({});
      setAqiNotice(null);
      await fetchGuidance(nextLoc, nextHousehold, undefined, {
        personaId: persona.id,
      });
    },
    [draftLocation, fetchGuidance],
  );

  const fetchLiveAqi = useCallback(
    async (cityOverride?: string) => {
      const queryCity = (cityOverride ?? draftLocation.city).trim();
      if (!queryCity) {
        setFieldErrors((prev) => ({
          ...prev,
          'location.city': 'City name is required before looking up live AQI',
        }));
        return;
      }

      const reqId = aqiReqRef.current.id + 1;
      aqiReqRef.current.id = reqId;
      aqiReqRef.current.controller?.abort();
      const controller = new AbortController();
      aqiReqRef.current.controller = controller;

      setIsFetchingAqi(true);
      setAqiNotice(null);

      try {
        const res = await fetch(
          `/api/aqi/lookup?city=${encodeURIComponent(queryCity)}`,
          { signal: controller.signal },
        );
        if (reqId !== aqiReqRef.current.id) return;

        if (!res.ok) {
          setAqiNotice({
            source: 'preset-fallback',
            note: 'Live AQI lookup unavailable. Using current entered air quality figures.',
          });
          return;
        }

        const lookup = (await res.json()) as AqiLookupResponse;
        if (reqId !== aqiReqRef.current.id) return;

        const nextLocation = applyLiveAqiToLocation(draftLocation, lookup);
        setDraftLocation(nextLocation);
        setFieldErrors((prev) => {
          const next = { ...prev };
          delete next['location.city'];
          delete next['location.pm25'];
          delete next['location.aqi'];
          delete next['location.tempC'];
          delete next['location.humidityPct'];
          return next;
        });
        setAqiNotice({
          source: lookup.source,
          note: lookup.note,
        });

        await fetchGuidance(nextLocation, draftHousehold, undefined, {
          personaId: activePersonaId,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (reqId === aqiReqRef.current.id) {
          setAqiNotice({
            source: 'preset-fallback',
            note: 'Live AQI request could not complete. Current readings remain active.',
          });
        }
      } finally {
        if (reqId === aqiReqRef.current.id) {
          setIsFetchingAqi(false);
        }
      }
    },
    [activePersonaId, draftHousehold, draftLocation, fetchGuidance],
  );

  const submitContext = useCallback(async (): Promise<boolean> => {
    const errors = validateIntakeClient(draftLocation, draftHousehold);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setGuidanceError('Review the highlighted fields before generating your plan.');
      return false;
    }

    setFieldErrors({});
    return fetchGuidance(draftLocation, draftHousehold, undefined, {
      personaId: activePersonaId,
    });
  }, [activePersonaId, draftHousehold, draftLocation, fetchGuidance]);

  const toggleAction = useCallback(
    async (actionId: string) => {
      const nextIds = selectedActionIds.includes(actionId)
        ? selectedActionIds.filter((id) => id !== actionId)
        : [...selectedActionIds, actionId];
      setSelectedActionIds(nextIds);
      await fetchGuidance(committedLocation, committedHousehold, nextIds, {
        isToggle: true,
      });
    },
    [committedHousehold, committedLocation, fetchGuidance, selectedActionIds],
  );

  const selectTopThreeRecommendations = useCallback(async () => {
    const categories: RecommendationCategory[] = [
      'low_emission_routine',
      'indoor_air_hack',
      'sustainable_alternative',
    ];
    const topIds = categories
      .map((cat) => guidance.recommendations.find((r) => r.category === cat)?.id)
      .filter((id): id is string => id !== undefined);
    setSelectedActionIds(topIds);
    await fetchGuidance(committedLocation, committedHousehold, topIds, {
      isToggle: true,
    });
  }, [committedHousehold, committedLocation, fetchGuidance, guidance.recommendations]);

  const clearAllRecommendations = useCallback(async () => {
    setSelectedActionIds([]);
    await fetchGuidance(committedLocation, committedHousehold, [], {
      isToggle: true,
    });
  }, [committedHousehold, committedLocation, fetchGuidance]);

  const askAssistant = useCallback(
    async (rawQuestion: string) => {
      const question = rawQuestion.trim();
      if (!question) {
        setAssistantError('Enter a question for the assistant.');
        return;
      }

      const reqId = assistantReqRef.current.id + 1;
      assistantReqRef.current.id = reqId;
      assistantReqRef.current.controller?.abort();
      const controller = new AbortController();
      assistantReqRef.current.controller = controller;

      setAssistantError(null);
      setIsAskingAssistant(true);

      const userTurn: AssistantThreadTurn = {
        id: `user-${Date.now()}-${reqId}`,
        role: 'user',
        content: question,
      };
      const priorHistory: AssistantMessage[] = includeAssistantHistory
        ? assistantMessages
            .slice(-18)
            .map((m) => ({ role: m.role, content: m.content }))
        : [];

      setAssistantMessages((prev) => [...prev, userTurn]);

      try {
        const res = await fetch('/api/assistant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question,
            location: sanitizeLocationForRequest(committedLocation),
            household: cleanHouseholdForApi(committedHousehold),
            activeActionIds: selectedActionIds,
            history: includeAssistantHistory ? priorHistory : undefined,
          }),
          signal: controller.signal,
        });

        if (reqId !== assistantReqRef.current.id) return;

        if (!res.ok) {
          let errData: ApiErrorResponse | null = null;
          try {
            errData = (await res.json()) as ApiErrorResponse;
          } catch {
            errData = null;
          }
          setAssistantError(
            errData?.error ?? `Assistant request failed (status ${res.status}).`,
          );
          return;
        }

        const reply = (await res.json()) as AssistantResponse;
        if (reqId !== assistantReqRef.current.id) return;

        const assistantTurn: AssistantThreadTurn = {
          id: `assistant-${Date.now()}-${reqId}`,
          role: 'assistant',
          content: reply.answer,
          impactHighlight: reply.impactHighlight,
          followUpSuggestions: reply.followUpSuggestions,
          providerMeta: reply.providerMeta,
        };

        setAssistantMessages((prev) => {
          const updated = [...prev, assistantTurn];
          savePersistedAssistantHistory(
            updated.map((m) => ({ role: m.role, content: m.content })),
          );
          return updated;
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (reqId === assistantReqRef.current.id) {
          setAssistantError(
            'Unable to reach the assistant right now. Try again in a moment.',
          );
        }
      } finally {
        if (reqId === assistantReqRef.current.id) {
          setIsAskingAssistant(false);
        }
      }
    },
    [
      assistantMessages,
      committedHousehold,
      committedLocation,
      includeAssistantHistory,
      selectedActionIds,
    ],
  );

  const clearAssistantHistory = useCallback(() => {
    setAssistantMessages([]);
    setAssistantError(null);
    clearPersistedAssistantHistory();
  }, []);

  const dismissPlanBanner = useCallback(() => {
    setPlanBanner(null);
  }, []);

  const resetToDefaultPlan = useCallback(async () => {
    const defaultPersona = getDemoPersonaById('persona-asthma-family');
    const defaultLoc = createDefaultLocation();
    const defaultHh = defaultPersona
      ? { ...defaultPersona.profile }
      : draftHousehold;
    setDraftLocation(defaultLoc);
    setDraftHousehold(defaultHh);
    setActivePersonaId(defaultPersona?.id ?? null);
    setPlanBanner(null);
    setFieldErrors({});
    if (
      typeof window !== 'undefined' &&
      (window.location.search.includes('plan=') ||
        window.location.pathname.startsWith('/plan/'))
    ) {
      window.history.replaceState({}, '', '/');
    }
    await fetchGuidance(defaultLoc, defaultHh, undefined, {
      personaId: defaultPersona?.id ?? null,
    });
  }, [draftHousehold, fetchGuidance]);

  const value = useMemo<GuidanceContextValue>(
    () => ({
      state: {
        draftLocation,
        draftHousehold,
        activePersonaId,
        committedLocation,
        committedHousehold,
        guidance,
        selectedActionIds,
        effectiveAfterSelection,
        categoryFilter,
        assistantMessages,
        includeAssistantHistory,
        activeView,
        isAssistantOpen,
        isShareModalOpen,
        planBanner,
      },
      actions: {
        updateLocationField,
        updateHouseholdField,
        selectLocationPreset,
        selectDemoPersona,
        fetchLiveAqi,
        submitContext,
        toggleAction,
        selectTopThreeRecommendations,
        clearAllRecommendations,
        setCategoryFilter,
        askAssistant,
        setIncludeAssistantHistory,
        clearAssistantHistory,
        setActiveView,
        setAssistantOpen,
        setShareModalOpen,
        dismissPlanBanner,
        resetToDefaultPlan,
        clearFieldError,
      },
      meta: {
        isLoadingGuidance,
        isReconcilingToggle,
        isFetchingAqi,
        isAskingAssistant,
        isHydratingPlan,
        guidanceError,
        aqiNotice,
        assistantError,
        fieldErrors,
        lastSyncedAt,
      },
    }),
    [
      draftLocation,
      draftHousehold,
      activePersonaId,
      committedLocation,
      committedHousehold,
      guidance,
      selectedActionIds,
      effectiveAfterSelection,
      categoryFilter,
      assistantMessages,
      includeAssistantHistory,
      activeView,
      isAssistantOpen,
      isShareModalOpen,
      planBanner,
      updateLocationField,
      updateHouseholdField,
      selectLocationPreset,
      selectDemoPersona,
      fetchLiveAqi,
      submitContext,
      toggleAction,
      selectTopThreeRecommendations,
      clearAllRecommendations,
      askAssistant,
      clearAssistantHistory,
      dismissPlanBanner,
      resetToDefaultPlan,
      clearFieldError,
      isLoadingGuidance,
      isReconcilingToggle,
      isFetchingAqi,
      isAskingAssistant,
      isHydratingPlan,
      guidanceError,
      aqiNotice,
      assistantError,
      fieldErrors,
      lastSyncedAt,
    ],
  );

  return <GuidanceContext value={value}>{children}</GuidanceContext>;
}

export function useGuidance(): GuidanceContextValue {
  const ctx = use(GuidanceContext);
  if (!ctx) {
    throw new Error('useGuidance must be used inside <GuidanceProvider>');
  }
  return ctx;
}
