import { z } from 'zod';
import { DEMO_PERSONAS } from '../../shared/presets.js';
import {
  AssistantMessageSchema,
  HouseholdProfileSchema,
  LocationContextSchema,
} from '../../shared/schemas.js';
import type {
  AssistantMessage,
  HouseholdProfile,
  LocationContext,
} from '../../shared/types.js';
import { createDefaultLocation, sanitizeLocationForRequest } from './locationUtils.js';

export const INTAKE_STORAGE_KEY = 'wsc:intake-state:v1';
export const ASSISTANT_STORAGE_KEY = 'wsc:assistant-session:v1';

export interface PersistedIntakeState {
  v: 1;
  location: LocationContext;
  household: HouseholdProfile;
  selectedActionIds?: string[];
  activePersonaId?: string | null;
}

const PersistedIntakeSchema = z.object({
  v: z.literal(1),
  location: LocationContextSchema,
  household: HouseholdProfileSchema,
  selectedActionIds: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  activePersonaId: z.string().trim().min(1).max(80).nullable().optional(),
});

const PersistedAssistantSchema = z.object({
  v: z.literal(1),
  history: z.array(AssistantMessageSchema).max(20),
});

function resolveStorage(override?: Storage | null): Storage | null {
  if (override !== undefined) {
    return override;
  }
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function getDefaultIntakeState(): PersistedIntakeState {
  const defaultPersona = DEMO_PERSONAS[0];
  return {
    v: 1,
    location: createDefaultLocation(),
    household: { ...defaultPersona.profile },
    selectedActionIds: undefined,
    activePersonaId: defaultPersona.id,
  };
}

export function loadPersistedIntakeState(
  storageOverride?: Storage | null,
): PersistedIntakeState {
  const fallback = getDefaultIntakeState();
  const storage = resolveStorage(storageOverride);
  if (!storage) {
    return fallback;
  }

  try {
    const raw = storage.getItem(INTAKE_STORAGE_KEY);
    if (!raw) {
      return fallback;
    }
    const parsed: unknown = JSON.parse(raw);
    const validated = PersistedIntakeSchema.safeParse(parsed);
    if (!validated.success) {
      return fallback;
    }
    return {
      v: 1,
      location: sanitizeLocationForRequest(validated.data.location),
      household: validated.data.household,
      selectedActionIds: validated.data.selectedActionIds,
      activePersonaId: validated.data.activePersonaId ?? null,
    };
  } catch {
    return fallback;
  }
}

export function savePersistedIntakeState(
  state: Omit<PersistedIntakeState, 'v'>,
  storageOverride?: Storage | null,
): void {
  const storage = resolveStorage(storageOverride);
  if (!storage) {
    return;
  }

  try {
    const sanitized = sanitizeLocationForRequest(state.location);
    const candidate: PersistedIntakeState = {
      v: 1,
      location: sanitized,
      household: state.household,
      selectedActionIds: state.selectedActionIds,
      activePersonaId: state.activePersonaId ?? null,
    };
    const validated = PersistedIntakeSchema.safeParse(candidate);
    if (!validated.success) {
      return;
    }
    storage.setItem(INTAKE_STORAGE_KEY, JSON.stringify(validated.data));
  } catch {
    // Ignore QuotaExceededError or private browsing restrictions
  }
}

export function loadPersistedAssistantHistory(
  storageOverride?: Storage | null,
): AssistantMessage[] {
  const storage = resolveStorage(storageOverride);
  if (!storage) {
    return [];
  }

  try {
    const raw = storage.getItem(ASSISTANT_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    const validated = PersistedAssistantSchema.safeParse(parsed);
    if (!validated.success) {
      return [];
    }
    return validated.data.history;
  } catch {
    return [];
  }
}

export function savePersistedAssistantHistory(
  history: AssistantMessage[],
  storageOverride?: Storage | null,
): void {
  const storage = resolveStorage(storageOverride);
  if (!storage) {
    return;
  }

  try {
    const trimmed = history.slice(-20);
    const validated = PersistedAssistantSchema.safeParse({
      v: 1,
      history: trimmed,
    });
    if (!validated.success) {
      return;
    }
    storage.setItem(ASSISTANT_STORAGE_KEY, JSON.stringify(validated.data));
  } catch {
    // Ignore storage errors
  }
}

export function clearPersistedAssistantHistory(
  storageOverride?: Storage | null,
): void {
  const storage = resolveStorage(storageOverride);
  if (!storage) {
    return;
  }

  try {
    storage.removeItem(ASSISTANT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
