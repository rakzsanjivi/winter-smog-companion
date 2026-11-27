import assert from 'node:assert/strict';

/**
 * Resolves the target server base URL without trailing slash.
 */
export function getBaseUrl() {
  const raw = process.env.E2E_BASE_URL || process.env.BASE_URL || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

function buildUrl(pathOrUrl) {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const normalized = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${getBaseUrl()}${normalized}`;
}

/**
 * Checks that API payloads / error responses do not leak stack traces or environment secrets.
 */
export function assertNoStackTraceOrSecret(payload, label = 'response') {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload ?? '');
  assert.ok(!/at Object\./.test(text), `${label} leaked stack trace ('at Object.')`);
  assert.ok(!/\n\s+at\s+[A-Za-z0-9_$<>.]+\s*\(/.test(text), `${label} leaked stack frame ('at ...(')`);
  assert.ok(!/"stack"\s*:/.test(text), `${label} leaked 'stack' property`);
  assert.ok(!/\bSyntaxError:/.test(text), `${label} leaked SyntaxError`);
  assert.ok(!/\bReferenceError:/.test(text), `${label} leaked ReferenceError`);
  assert.ok(!/\bTypeError:/.test(text), `${label} leaked TypeError`);
  assert.ok(!/node_modules[\\/]/.test(text), `${label} leaked node_modules path`);
  assert.ok(!/[a-zA-Z]:\\virtula war/i.test(text), `${label} leaked local workspace path`);
  assert.ok(!/\bsk-[A-Za-z0-9_-]{12,}/.test(text), `${label} leaked OpenAI-style API key`);
  assert.ok(!/\bAIza[0-9A-Za-z_-]{12,}/.test(text), `${label} leaked Gemini-style API key`);
  assert.ok(!/\bprocess\.env\b/.test(text), `${label} leaked process.env reference`);
}

/**
 * Performs an HTTP request returning parsed JSON (or null if invalid JSON) and metadata.
 */
export async function requestJson(pathOrUrl, options = {}) {
  const {
    method = 'GET',
    body,
    rawBody,
    headers = {},
    timeoutMs = 10000,
    checkHygiene = true,
  } = options;

  const finalHeaders = {
    Accept: 'application/json',
    ...headers,
  };

  let requestBody;
  if (rawBody !== undefined) {
    requestBody = rawBody;
  } else if (body !== undefined) {
    if (typeof body === 'string') {
      requestBody = body;
    } else {
      requestBody = JSON.stringify(body);
      if (!Object.keys(finalHeaders).some((k) => k.toLowerCase() === 'content-type')) {
        finalHeaders['Content-Type'] = 'application/json';
      }
    }
  }

  const start = performance.now();
  const res = await fetch(buildUrl(pathOrUrl), {
    method,
    headers: finalHeaders,
    body: requestBody,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const durationMs = performance.now() - start;

  const rawText = await res.text();
  const contentType = res.headers.get('content-type') || '';
  let parsed = null;
  let parseError = null;
  if (rawText.length > 0) {
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      parseError = err;
    }
  }

  if (checkHygiene) {
    assertNoStackTraceOrSecret(rawText, `${method} ${pathOrUrl}`);
  }

  return {
    status: res.status,
    ok: res.ok,
    headers: res.headers,
    contentType,
    rawText,
    body: parsed,
    parseError,
    durationMs,
  };
}

/**
 * Performs an HTTP request returning raw text (HTML, assets, etc.).
 */
export async function requestText(pathOrUrl, options = {}) {
  const {
    method = 'GET',
    headers = {},
    timeoutMs = 10000,
    checkHygiene = true,
  } = options;

  const start = performance.now();
  const res = await fetch(buildUrl(pathOrUrl), {
    method,
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const durationMs = performance.now() - start;
  const text = await res.text();
  const contentType = res.headers.get('content-type') || '';

  if (checkHygiene) {
    assertNoStackTraceOrSecret(text, `${method} ${pathOrUrl}`);
  }

  return {
    status: res.status,
    ok: res.ok,
    headers: res.headers,
    contentType,
    text,
    durationMs,
  };
}

/**
 * Verifies PROJECT.md error contract: structured JSON { error: string, fieldErrors?: Record<string,string> },
 * never 500, and zero stack traces or secrets.
 */
export function assertErrorContract(res, expectedStatuses, label = 'API error') {
  const allowed = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];
  assert.notEqual(res.status, 500, `${label} must never return HTTP 500 (body: ${res.rawText})`);
  assert.ok(
    allowed.includes(res.status),
    `${label} expected status in [${allowed.join(', ')}], got ${res.status} (body: ${res.rawText})`,
  );
  assert.ok(
    res.contentType.toLowerCase().includes('application/json'),
    `${label} expected application/json content-type, got '${res.contentType}'`,
  );
  assert.ok(res.body && typeof res.body === 'object', `${label} must return valid JSON object`);
  assert.equal(typeof res.body.error, 'string', `${label} error field must be a string`);
  assert.ok(res.body.error.trim().length > 0, `${label} error field must be non-empty`);
  if (res.body.fieldErrors !== undefined) {
    assert.ok(
      res.body.fieldErrors !== null &&
        typeof res.body.fieldErrors === 'object' &&
        !Array.isArray(res.body.fieldErrors),
      `${label} fieldErrors must be a plain record when present`,
    );
  }
  assertNoStackTraceOrSecret(res.rawText ?? res.body, label);
}
