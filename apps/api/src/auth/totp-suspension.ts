/**
 * Temporary authenticator suspension (owner, 22 Dec 2026).
 * Default suspended for testing/production phase. Re-enable by setting
 * TOTP_SUSPENDED=false (or 0/no/off) and redeploying API. Existing
 * secrets/recovery codes are retained untouched.
 */
export function totpSuspended(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.TOTP_SUSPENDED;
  if (raw === undefined || raw.trim() === '') return true;
  return !['false', '0', 'no', 'off'].includes(raw.trim().toLowerCase());
}
export const TOTP_SUSPENDED_MESSAGE = 'Authenticator is temporarily suspended';
