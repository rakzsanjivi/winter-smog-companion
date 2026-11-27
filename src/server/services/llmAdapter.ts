import { z } from 'zod';
import type {
  AssistantRequest,
  AssistantResponse,
  GuidanceRequest,
  GuidanceResponse,
} from '../../shared/types.js';

export interface LlmAdapterOptions {
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export interface LlmGuidanceEnrichment {
  headline: string;
  diagnosis: string;
  primaryDrivers: string[];
  causalExplanations?: Record<string, string>;
}

export interface LlmAssistantEnrichment {
  answer: string;
  impactHighlight?: {
    metric: string;
    delta: string;
    explanation: string;
  };
  followUpSuggestions: string[];
}

export type LlmFailureReason =
  | 'unconfigured'
  | 'timeout'
  | 'http_error'
  | 'invalid_json'
  | 'validation_failed'
  | 'network_error';

export type LlmEnrichmentResult<T> =
  | { ok: true; data: T; model: string }
  | { ok: false; reason: LlmFailureReason };

const LlmGuidanceEnrichmentSchema = z.object({
  headline: z.string().trim().min(10).max(240),
  diagnosis: z.string().trim().min(30).max(1500),
  primaryDrivers: z.array(z.string().trim().min(3).max(180)).min(2).max(5),
  causalExplanations: z
    .record(z.string().trim().min(1).max(80), z.string().trim().min(15).max(500))
    .optional(),
});

const LlmAssistantEnrichmentSchema = z.object({
  answer: z.string().trim().min(20).max(2500),
  impactHighlight: z
    .object({
      metric: z.string().trim().min(2).max(100),
      delta: z.string().trim().min(1).max(80),
      explanation: z.string().trim().min(10).max(400),
    })
    .optional(),
  followUpSuggestions: z.array(z.string().trim().min(5).max(160)).min(1).max(4),
});

interface ProviderConfig {
  provider: 'gemini' | 'openai' | 'ollama';
  model: string;
  baseUrl: string;
  apiKey?: string;
}

const DEFAULT_TIMEOUT_MS = 5500;

function readTrimmedEnv(
  env: Record<string, string | undefined>,
  key: string,
): string | undefined {
  const raw = env[key];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function validateHttpUrl(rawUrl: string): string | undefined {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

function resolveProviders(
  env: Record<string, string | undefined>,
): ProviderConfig[] {
  if (readTrimmedEnv(env, 'WINTER_SMOG_DISABLE_LLM') === 'true') {
    return [];
  }

  const providers: ProviderConfig[] = [];

  const geminiKey = readTrimmedEnv(env, 'GEMINI_API_KEY');
  if (geminiKey) {
    providers.push({
      provider: 'gemini',
      model: readTrimmedEnv(env, 'GEMINI_MODEL') ?? 'gemini-2.5-flash',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: geminiKey,
    });
  }

  const openaiKey = readTrimmedEnv(env, 'OPENAI_API_KEY');
  if (openaiKey) {
    const rawOpenAiBase =
      readTrimmedEnv(env, 'OPENAI_BASE_URL') ?? 'https://api.openai.com/v1';
    const validBase = validateHttpUrl(rawOpenAiBase);
    if (validBase) {
      providers.push({
        provider: 'openai',
        model: readTrimmedEnv(env, 'OPENAI_MODEL') ?? 'gpt-4o-mini',
        baseUrl: validBase,
        apiKey: openaiKey,
      });
    }
  }

  const ollamaRaw = readTrimmedEnv(env, 'OLLAMA_BASE_URL');
  if (ollamaRaw) {
    const validOllama = validateHttpUrl(ollamaRaw);
    if (validOllama) {
      providers.push({
        provider: 'ollama',
        model: readTrimmedEnv(env, 'OLLAMA_MODEL') ?? 'llama3.2',
        baseUrl: validOllama,
      });
    }
  }

  return providers;
}

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fenceMatch && typeof fenceMatch[1] === 'string') {
    return fenceMatch[1].trim();
  }
  return trimmed;
}

function extractGeminiText(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return undefined;
  const first = candidates[0] as { content?: { parts?: unknown[] } };
  const parts = first?.content?.parts;
  if (!Array.isArray(parts)) return undefined;
  for (const part of parts) {
    if (
      part &&
      typeof part === 'object' &&
      typeof (part as { text?: unknown }).text === 'string'
    ) {
      return (part as { text: string }).text;
    }
  }
  return undefined;
}

function extractOpenAiText(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return undefined;
  const first = choices[0] as { message?: { content?: unknown } };
  const content = first?.message?.content;
  return typeof content === 'string' ? content : undefined;
}

function extractOllamaText(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const response = (payload as { response?: unknown }).response;
  return typeof response === 'string' ? response : undefined;
}

async function callProviderJson(
  config: ProviderConfig,
  systemPrompt: string,
  userPrompt: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<{ ok: true; text: string } | { ok: false; reason: LlmFailureReason }> {
  const controller = new AbortController();
  const boundedTimeout =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => {
    controller.abort();
  }, boundedTimeout);

  try {
    let response: Response;

    if (config.provider === 'gemini') {
      const endpoint = `${config.baseUrl}/models/${encodeURIComponent(
        config.model,
      )}:generateContent`;
      response = await fetchFn(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': config.apiKey ?? '',
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.35,
          },
        }),
      });
    } else if (config.provider === 'openai') {
      const endpoint = `${config.baseUrl}/chat/completions`;
      response = await fetchFn(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey ?? ''}`,
        },
        body: JSON.stringify({
          model: config.model,
          temperature: 0.35,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
    } else {
      const endpoint = `${config.baseUrl}/api/generate`;
      response = await fetchFn(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: config.model,
          stream: false,
          format: 'json',
          system: systemPrompt,
          prompt: userPrompt,
        }),
      });
    }

    if (!response.ok) {
      return { ok: false, reason: 'http_error' };
    }

    const rawBody = await response.text();
    let parsedEnvelope: unknown;
    try {
      parsedEnvelope = JSON.parse(rawBody);
    } catch {
      return { ok: false, reason: 'invalid_json' };
    }

    const extractedText =
      config.provider === 'gemini'
        ? extractGeminiText(parsedEnvelope)
        : config.provider === 'openai'
          ? extractOpenAiText(parsedEnvelope)
          : extractOllamaText(parsedEnvelope);

    if (!extractedText) {
      return { ok: false, reason: 'invalid_json' };
    }

    return { ok: true, text: extractedText };
  } catch (err) {
    if (
      controller.signal.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      return { ok: false, reason: 'timeout' };
    }
    return { ok: false, reason: 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

function buildGuidancePrompts(
  request: GuidanceRequest,
  baselineGuidance: GuidanceResponse,
): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    'You are the Winter Smog Companion narrative enrichment layer.',
    'Return strictly valid JSON matching:',
    '{"headline": string, "diagnosis": string, "primaryDrivers": string[], "causalExplanations"?: Record<string, string>}.',
    'Stay strictly grounded in the provided location, household constraints, and authoritative physics metrics.',
    'Do not invent numeric reductions or contradict the provided baseline/afterSelection values.',
  ].join(' ');

  const userPrompt = JSON.stringify({
    location: request.location,
    household: request.household,
    authoritativeMetrics: {
      bestOutdoorWindow: baselineGuidance.situationBrief.bestOutdoorWindow,
      peakRiskWindow: baselineGuidance.situationBrief.peakRiskWindow,
      baseline: baselineGuidance.baseline,
      afterSelection: baselineGuidance.afterSelection,
      selectedActionIds: baselineGuidance.selectedActionIds,
    },
    candidateActions: baselineGuidance.recommendations.map((rec) => ({
      id: rec.id,
      category: rec.category,
      title: rec.title,
      directImpact: rec.directImpact,
    })),
    localBrief: baselineGuidance.situationBrief,
  });

  return { systemPrompt, userPrompt };
}

function buildAssistantPrompts(
  request: AssistantRequest,
  guidance: GuidanceResponse,
  localReply: AssistantResponse,
): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    'You are the Winter Smog Companion grounded assistant.',
    'Return strictly valid JSON matching:',
    '{"answer": string, "impactHighlight"?: {"metric": string, "delta": string, "explanation": string}, "followUpSuggestions": string[]}.',
    'Ground every claim in the supplied location, household profile, active actions, and exposure numbers.',
  ].join(' ');

  const userPrompt = JSON.stringify({
    question: request.question,
    history: request.history ?? [],
    location: request.location,
    household: request.household,
    activeActionIds: request.activeActionIds,
    authoritativeMetrics: {
      bestOutdoorWindow: guidance.situationBrief.bestOutdoorWindow,
      peakRiskWindow: guidance.situationBrief.peakRiskWindow,
      baseline: guidance.baseline,
      afterSelection: guidance.afterSelection,
    },
    localDraft: {
      answer: localReply.answer,
      impactHighlight: localReply.impactHighlight,
      followUpSuggestions: localReply.followUpSuggestions,
    },
  });

  return { systemPrompt, userPrompt };
}

export async function enrichGuidanceWithLlm(
  request: GuidanceRequest,
  baselineGuidance: GuidanceResponse,
  options: LlmAdapterOptions = {},
): Promise<LlmEnrichmentResult<LlmGuidanceEnrichment>> {
  const env = options.env ?? process.env;
  const providers = resolveProviders(env);
  if (providers.length === 0) {
    return { ok: false, reason: 'unconfigured' };
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, reason: 'network_error' };
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const { systemPrompt, userPrompt } = buildGuidancePrompts(
    request,
    baselineGuidance,
  );

  let lastFailure: LlmFailureReason = 'network_error';

  for (const config of providers) {
    const rawResult = await callProviderJson(
      config,
      systemPrompt,
      userPrompt,
      fetchFn,
      timeoutMs,
    );
    if (!rawResult.ok) {
      lastFailure = rawResult.reason;
      continue;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(stripMarkdownFences(rawResult.text));
    } catch {
      lastFailure = 'invalid_json';
      continue;
    }

    const validated = LlmGuidanceEnrichmentSchema.safeParse(parsedJson);
    if (!validated.success) {
      lastFailure = 'validation_failed';
      continue;
    }

    return {
      ok: true,
      data: validated.data,
      model: `${config.provider}:${config.model}`,
    };
  }

  return { ok: false, reason: lastFailure };
}

export async function enrichAssistantWithLlm(
  request: AssistantRequest,
  guidance: GuidanceResponse,
  localReply: AssistantResponse,
  options: LlmAdapterOptions = {},
): Promise<LlmEnrichmentResult<LlmAssistantEnrichment>> {
  const env = options.env ?? process.env;
  const providers = resolveProviders(env);
  if (providers.length === 0) {
    return { ok: false, reason: 'unconfigured' };
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, reason: 'network_error' };
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const { systemPrompt, userPrompt } = buildAssistantPrompts(
    request,
    guidance,
    localReply,
  );

  let lastFailure: LlmFailureReason = 'network_error';

  for (const config of providers) {
    const rawResult = await callProviderJson(
      config,
      systemPrompt,
      userPrompt,
      fetchFn,
      timeoutMs,
    );
    if (!rawResult.ok) {
      lastFailure = rawResult.reason;
      continue;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(stripMarkdownFences(rawResult.text));
    } catch {
      lastFailure = 'invalid_json';
      continue;
    }

    const validated = LlmAssistantEnrichmentSchema.safeParse(parsedJson);
    if (!validated.success) {
      lastFailure = 'validation_failed';
      continue;
    }

    return {
      ok: true,
      data: validated.data,
      model: `${config.provider}:${config.model}`,
    };
  }

  return { ok: false, reason: lastFailure };
}
