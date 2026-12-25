// Dedicated PostHog Logs exporter (OTLP/HTTP JSON). Only lines passed to posthogLog()
// leave the Worker; console output is not forwarded. Never pass user-entered data.

export interface PostHogLogEnv {
  POSTHOG_PROJECT_TOKEN?: string;
  POSTHOG_HOST?: string;
}

const SEVERITY = { info: 9, warn: 13, error: 17 } as const;

let warnedMissingConfig = false;

export function posthogLog(
  env: PostHogLogEnv,
  ctx: { waitUntil(promise: Promise<unknown>): void },
  requestUrl: string,
  level: keyof typeof SEVERITY,
  body: string,
  attributes: Record<string, string | number> = {},
): void {
  const token = env.POSTHOG_PROJECT_TOKEN;
  const host = env.POSTHOG_HOST;
  if (!token || !host) {
    // Warn during local development only; deployed Workers without PostHog stay quiet.
    const { hostname } = new URL(requestUrl);
    if (!warnedMissingConfig && (hostname === 'localhost' || hostname === '127.0.0.1')) {
      warnedMissingConfig = true;
      const missing = token ? 'POSTHOG_HOST' : 'POSTHOG_PROJECT_TOKEN';
      console.warn(
        `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`,
      );
    }
    return;
  }

  const payload = {
    resourceLogs: [{
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'sam-arena-api' } }] },
      scopeLogs: [{
        scope: { name: 'posthog-logs' },
        logRecords: [{
          timeUnixNano: `${Date.now()}000000`,
          severityNumber: SEVERITY[level],
          severityText: level.toUpperCase(),
          body: { stringValue: body },
          attributes: Object.entries(attributes).map(([key, value]) => ({
            key,
            value: typeof value === 'number' ? { doubleValue: value } : { stringValue: value },
          })),
        }],
      }],
    }],
  };

  // Sent in the background so the response is never held up by log delivery.
  const send = async () => {
    try {
      await fetch(new URL('/i/v1/logs', host), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      // Log delivery is best-effort.
    }
  };
  ctx.waitUntil(send());
}
