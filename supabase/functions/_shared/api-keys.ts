export function readNamedApiKey(
  raw: string | undefined,
  preferredName = "default",
): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      const preferred = record[preferredName];
      if (typeof preferred === "string" && preferred.trim()) {
        return preferred.trim();
      }
      for (const value of Object.values(record)) {
        if (typeof value === "string" && value.trim()) {
          return value.trim();
        }
      }
      return undefined;
    }
    return undefined;
  } catch {
    return trimmed;
  }
}

export function selectSecretApiKey(env: {
  secretKeysJson?: string;
  secretKey?: string;
  legacyServiceRoleKey?: string;
}): string {
  const modern =
    readNamedApiKey(env.secretKeysJson) ?? env.secretKey?.trim() ?? undefined;
  if (modern) return modern;

  const legacy = env.legacyServiceRoleKey?.trim();
  if (legacy) return legacy;

  throw new Error("SUPABASE_SECRET_KEYS or SUPABASE_SERVICE_ROLE_KEY is not configured");
}

export function selectPublishableApiKey(env: {
  publishableKeysJson?: string;
  publishableKey?: string;
  legacyAnonKey?: string;
}): string {
  const modern =
    readNamedApiKey(env.publishableKeysJson) ?? env.publishableKey?.trim() ?? undefined;
  if (modern) return modern;

  const legacy = env.legacyAnonKey?.trim();
  if (legacy) return legacy;

  throw new Error("SUPABASE_PUBLISHABLE_KEYS or SUPABASE_ANON_KEY is not configured");
}

export function buildPublicFunctionHeaders(publishableKey?: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (!publishableKey) return headers;
  headers.apikey = publishableKey;
  if (!publishableKey.startsWith("sb_")) {
    headers.Authorization = `Bearer ${publishableKey}`;
  }
  return headers;
}
