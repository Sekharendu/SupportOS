export interface OrgContext {
  id: string;
  name: string;
  rate_limit_per_min: number;
}

export interface RateLimitContext {
  remaining: number;
  resetAt: number;
}