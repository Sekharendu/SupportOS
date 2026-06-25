export interface ValidationError {
  field: string;
  message: string;
}

export interface SignupInput {
  organizationName: string;
  email: string;
  password: string;
}

export type ValidationResult =
  | { ok: true }
  | { ok: false; details: ValidationError[] };

// RFC-ish practical email regex. Not a strict RFC 5322 parser, but
// catches the common invalid forms (no @, no domain, spaces, double @).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MIN_ORG_NAME = 1;
const MAX_ORG_NAME = 100;
const MIN_PASSWORD = 8;

/** Returns null if valid, else a human-readable error message. */
export function validateEmail(email: string): string | null {
  if (typeof email !== 'string') return 'Email must be a string';
  const trimmed = email.trim();
  if (trimmed.length === 0) return 'Email is required';
  if (!EMAIL_RE.test(trimmed)) return 'Email is not valid';
  return null;
}

/** Returns null if valid, else a human-readable error message. */
export function validateOrgName(name: string): string | null {
  if (typeof name !== 'string') return 'Organization name must be a string';
  const trimmed = name.trim();
  if (trimmed.length < MIN_ORG_NAME) return 'Organization name is required';
  if (trimmed.length > MAX_ORG_NAME) {
    return `Organization name must be at most ${MAX_ORG_NAME} characters`;
  }
  return null;
}

/** Returns null if valid, else a human-readable error message. */
export function validatePassword(password: string): string | null {
  if (typeof password !== 'string') return 'Password must be a string';
  if (password.length < MIN_PASSWORD) {
    return `Password must be at least ${MIN_PASSWORD} characters`;
  }
  if (!/[a-zA-Z]/.test(password)) {
    return 'Password must contain at least one letter';
  }
  if (!/\d/.test(password)) {
    return 'Password must contain at least one digit';
  }
  return null;
}

/** Aggregates all three validators; returns ok:false with every error collected. */
export function validateSignupInput(input: Partial<SignupInput>): ValidationResult {
  const details: ValidationError[] = [];

  const orgError = validateOrgName(input.organizationName ?? '');
  if (orgError) details.push({ field: 'organization_name', message: orgError });

  const emailError = validateEmail(input.email ?? '');
  if (emailError) details.push({ field: 'email', message: emailError });

  const pwError = validatePassword(input.password ?? '');
  if (pwError) details.push({ field: 'password', message: pwError });

  return details.length === 0 ? { ok: true } : { ok: false, details };
}