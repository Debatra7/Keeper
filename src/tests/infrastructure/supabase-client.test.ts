import { describe, expect, it } from 'vitest';
import { isSessionRevokedError } from '../../infrastructure/supabase/client';

describe('isSessionRevokedError', () => {
  it('detects session_revoked raised by keeper_session_ok', () => {
    expect(isSessionRevokedError(new Error('session_revoked'))).toBe(true);
  });

  it('detects device_revoked raised by the device binding check', () => {
    expect(isSessionRevokedError(new Error('device_revoked'))).toBe(true);
  });

  it('matches PostgREST-style error objects', () => {
    expect(isSessionRevokedError({ code: 'P0001', message: 'session_revoked' })).toBe(true);
  });

  it('ignores unrelated errors', () => {
    expect(isSessionRevokedError(new Error('device_limit_reached'))).toBe(false);
    expect(isSessionRevokedError(new Error('network request failed'))).toBe(false);
    expect(isSessionRevokedError(null)).toBe(false);
    expect(isSessionRevokedError(undefined)).toBe(false);
  });
});
