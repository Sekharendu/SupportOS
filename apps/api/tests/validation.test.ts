import { describe, it, expect } from 'vitest';
import {
  validateEmail,
  validateOrgName,
  validatePassword,
  validateSignupInput,
} from '../src/validation/index.js';

describe('validateEmail', () => {
  it('accepts a normal email', () => {
    expect(validateEmail('owner@acme.com')).toBeNull();
  });

  it('trims surrounding whitespace before checking', () => {
    expect(validateEmail('  owner@acme.com  ')).toBeNull();
  });

  it('rejects empty string', () => {
    expect(validateEmail('')).toBe('Email is required');
  });

  it('rejects whitespace-only string', () => {
    expect(validateEmail('   ')).toBe('Email is required');
  });

  it('rejects missing @', () => {
    expect(validateEmail('owneracme.com')).toBe('Email is not valid');
  });

  it('rejects missing domain', () => {
    expect(validateEmail('owner@')).toBe('Email is not valid');
  });

  it('rejects missing TLD', () => {
    expect(validateEmail('owner@acme')).toBe('Email is not valid');
  });

  it('rejects double @', () => {
    expect(validateEmail('owner@@acme.com')).toBe('Email is not valid');
  });

  it('rejects embedded spaces', () => {
    expect(validateEmail('own er@acme.com')).toBe('Email is not valid');
  });
});

describe('validateOrgName', () => {
  it('accepts a normal name', () => {
    expect(validateOrgName('Acme')).toBeNull();
  });

  it('trims surrounding whitespace before checking length', () => {
    expect(validateOrgName('  Acme  ')).toBeNull();
  });

  it('rejects empty string', () => {
    expect(validateOrgName('')).toBe('Organization name is required');
  });

  it('rejects whitespace-only string', () => {
    expect(validateOrgName('   ')).toBe('Organization name is required');
  });

  it('rejects a name longer than 100 chars', () => {
    expect(validateOrgName('x'.repeat(101))).toBe(
      'Organization name must be at most 100 characters',
    );
  });

  it('accepts exactly 100 chars', () => {
    expect(validateOrgName('x'.repeat(100))).toBeNull();
  });
});

describe('validatePassword', () => {
  it('accepts a strong-ish password', () => {
    expect(validatePassword('S3cret!xx')).toBeNull();
  });

  it('rejects shorter than 8 chars', () => {
    expect(validatePassword('Ab1defg')).toBe(
      'Password must be at least 8 characters',
    );
  });

  it('accepts exactly 8 chars with letter + digit', () => {
    expect(validatePassword('Abcdefg1')).toBeNull();
  });

  it('rejects no letters', () => {
    expect(validatePassword('12345678')).toBe(
      'Password must contain at least one letter',
    );
  });

  it('rejects no digits', () => {
    expect(validatePassword('abcdefgh')).toBe(
      'Password must contain at least one digit',
    );
  });
});

describe('validateSignupInput (aggregation)', () => {
  it('returns ok:true for fully valid input', () => {
    const r = validateSignupInput({
      organizationName: 'Acme',
      email: 'owner@acme.com',
      password: 'S3cret!xx',
    });
    expect(r).toEqual({ ok: true });
  });

  it('returns ok:false with a single error for one bad field', () => {
    const r = validateSignupInput({
      organizationName: 'Acme',
      email: 'bad',
      password: 'S3cret!xx',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.details).toHaveLength(1);
    if (!r.ok) expect(r.details[0]?.field).toBe('email');
  });

  it('collects all errors when every field is bad', () => {
    const r = validateSignupInput({
      organizationName: '',
      email: '',
      password: '',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.details).toHaveLength(3);
      const fields = r.details.map((d) => d.field).sort();
      expect(fields).toEqual(['email', 'organization_name', 'password']);
    }
  });

  it('treats missing fields as if provided empty strings', () => {
    const r = validateSignupInput({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.details).toHaveLength(3);
  });
});