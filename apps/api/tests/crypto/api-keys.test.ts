import { describe, it, expect } from 'vitest';

// Set pepper BEFORE importing crypto functions so they use a known value.
process.env.API_KEY_PEPPER = 'test-pepper-for-unit-tests';

import {
  generateRawApiKey,
  hashApiKey,
  verifyApiKey,
} from '../../src/crypto/api-keys.js';

describe('generateRawApiKey', () => {
  it('produces a base64url string of the expected length', () => {
    const key = generateRawApiKey();
    expect(key).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(key.length).toBe(43); // 32 bytes → base64url → 43 chars
  });

  it('produces different keys on repeated calls', () => {
    const keys = new Set<string>();
    for (let i = 0; i < 100; i++) {
      keys.add(generateRawApiKey());
    }
    expect(keys.size).toBe(100);
  });

  it('does not contain padding characters', () => {
    for (let i = 0; i < 50; i++) {
      const key = generateRawApiKey();
      expect(key).not.toContain('=');
      expect(key).not.toContain('+');
      expect(key).not.toContain('/');
    }
  });
});

describe('hashApiKey', () => {
  it('returns a 64-char hex string (sha256)', () => {
    const hash = hashApiKey('some-test-key');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic for the same input + pepper', () => {
    const h1 = hashApiKey('deterministic-key');
    const h2 = hashApiKey('deterministic-key');
    expect(h1).toBe(h2);
  });

  it('produces different hashes for different inputs', () => {
    const h1 = hashApiKey('key-a');
    const h2 = hashApiKey('key-b');
    expect(h1).not.toBe(h2);
  });

  it('produces different hashes for different peppers', () => {
    const oldPepper = process.env.API_KEY_PEPPER;
    const h1 = hashApiKey('same-key');
    process.env.API_KEY_PEPPER = 'different-pepper';
    const h2 = hashApiKey('same-key');
    process.env.API_KEY_PEPPER = oldPepper;
    expect(h1).not.toBe(h2);
  });
});

describe('verifyApiKey', () => {
  it('returns true for a matching raw key and hash', () => {
    const raw = generateRawApiKey();
    const hash = hashApiKey(raw);
    expect(verifyApiKey(raw, hash)).toBe(true);
  });

  it('returns false for a wrong raw key', () => {
    const raw = generateRawApiKey();
    const hash = hashApiKey(raw);
    const wrong = generateRawApiKey();
    expect(verifyApiKey(wrong, hash)).toBe(false);
  });

  it('returns false for a malformed hash (length mismatch)', () => {
    expect(verifyApiKey('some-key', 'short')).toBe(false);
  });

  it('returns false for a completely different hash', () => {
    const raw = generateRawApiKey();
    const otherRaw = generateRawApiKey();
    const otherHash = hashApiKey(otherRaw);
    expect(verifyApiKey(raw, otherHash)).toBe(false);
  });

  it('returns false when the pepper has changed', () => {
    const oldPepper = process.env.API_KEY_PEPPER;
    const raw = generateRawApiKey();
    const hash = hashApiKey(raw);
    process.env.API_KEY_PEPPER = 'wrong-pepper';
    const result = verifyApiKey(raw, hash);
    process.env.API_KEY_PEPPER = oldPepper;
    expect(result).toBe(false);
  });

  it('handles a round-trip generate → hash → verify for many keys', () => {
    for (let i = 0; i < 50; i++) {
      const raw = generateRawApiKey();
      const hash = hashApiKey(raw);
      expect(verifyApiKey(raw, hash)).toBe(true);
    }
  });
});