// Types and helpers for two-step sign-in, API tokens and audit integrity.

export interface LoginOut {
  id: string | null;
  username: string | null;
  roles: string[];
  mfa_required: boolean;
  mfa_token: string | null;
  mfa_setup_required: boolean;
}

export interface MfaStatus {
  enabled: boolean;
  setup_required: boolean;
  recovery_codes_remaining: number;
}

export interface MfaSetup {
  secret: string;
  otpauth_uri: string;
}

export interface ApiToken {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  owner_username: string | null;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface CreatedApiToken extends ApiToken {
  token: string;
}

export interface AuditVerifyResult {
  ok: boolean;
  checked: number;
  head_hash: string | null;
  problem: { seq: number; id: string; reason: string } | null;
}

/** Pulls a human-readable `detail` out of an error response. */
export async function errorDetail(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => ({}));
  return typeof body?.detail === "string" ? body.detail : fallback;
}

/** Normalises what a person typed into the code field: a 6-digit
 * authenticator code (spaces stripped) or a recovery code such as
 * "a1b2c3-d4e5f6" (lower-cased, trimmed). */
export function normalizeCode(raw: string): string {
  const trimmed = raw.trim();
  if (/^[\d\s]+$/.test(trimmed)) return trimmed.replace(/\s+/g, "");
  return trimmed.toLowerCase().replace(/\s+/g, "");
}

export function isTotpCode(code: string): boolean {
  return /^\d{6}$/.test(code);
}

export function isAcceptableCode(raw: string): boolean {
  const code = normalizeCode(raw);
  return isTotpCode(code) || /^[0-9a-f]{6}-?[0-9a-f]{6}$/.test(code);
}

/** Only same-origin relative paths are valid redirect targets. */
export function safeNext(raw: string | null): string {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
}

export function formatExpiry(expiresAt: string | null, now: Date = new Date()): string {
  if (!expiresAt) return "Never";
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return "Unknown";
  const days = Math.ceil((date.getTime() - now.getTime()) / 86_400_000);
  const when = date.toISOString().slice(0, 10);
  if (days < 0) return `Expired ${when}`;
  if (days === 0) return `Today (${when})`;
  return `${when} (in ${days} ${days === 1 ? "day" : "days"})`;
}

export function shortHash(hash: string): string {
  return `${hash.slice(0, 16)}…`;
}

/** Plain-text file offered for download after enrolment. */
export function recoveryCodesText(codes: string[]): string {
  return [
    "Healer recovery codes",
    "Each code can be used once if you lose your authenticator.",
    "",
    ...codes,
    "",
  ].join("\n");
}
