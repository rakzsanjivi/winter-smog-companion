import { decodePlanPayload } from '../../shared/communityEngine.js';
import type { ShareablePlanPayload } from '../../shared/types.js';

export type UrlPlanSource =
  | {
      kind: 'query';
      encoded: string;
      decoded:
        | { ok: true; data: ShareablePlanPayload }
        | { ok: false; error: string };
    }
  | {
      kind: 'server-id';
      id: string;
    }
  | {
      kind: 'none';
    };

export function detectUrlPlanSource(search: string, pathname: string): UrlPlanSource {
  try {
    const params = new URLSearchParams(search);
    const encoded = params.get('plan');
    if (encoded !== null) {
      return {
        kind: 'query',
        encoded,
        decoded: decodePlanPayload(encoded),
      };
    }
  } catch {
    // Ignore malformed query string
  }

  const match = /^\/plan\/([^/]+)\/?$/.exec(pathname);
  if (match && match[1]) {
    try {
      const id = decodeURIComponent(match[1]).trim();
      if (id.length > 0) {
        return { kind: 'server-id', id };
      }
    } catch {
      return { kind: 'server-id', id: match[1] };
    }
  }

  return { kind: 'none' };
}
