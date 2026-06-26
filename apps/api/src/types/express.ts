import type { OrgContext, RateLimitContext } from './auth.js';

/* eslint-disable @typescript-eslint/no-namespace */
export {};

declare global {
  namespace Express {
    interface Request {
      organization?: OrgContext;
      rateLimit?: RateLimitContext;
    }
  }
}