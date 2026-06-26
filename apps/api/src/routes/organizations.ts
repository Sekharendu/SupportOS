import { Router, type Request, type Response, type NextFunction } from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createPool, type Pool } from '@supportos/db';
import { createSupabaseAdminClient } from '../config/supabase.js';
import {
  validateSignupInput,
  type SignupInput,
} from '../validation/index.js';
import {
  createOrganizationAndOwner,
  DuplicateEmailError,
  type SignupDeps,
} from '../services/signup.js';
import { regenerateApiKey } from '../services/regenerate-key.js';
import { requireApiKey } from '../middleware/api-key-auth.js';
import { rateLimit } from '../middleware/rate-limit.js';

export const organizationsRouter = Router();

let pool: Pool | null = null;
function getPool(): Pool {
  if (depsOverride?.pool) return depsOverride.pool;
  if (!pool) pool = createPool({ max: 4 });
  return pool;
}

export interface SignupDepsOverride {
  supabaseAdmin?: SupabaseClient;
  pool?: Pool;
}

/**
 * TEST-ONLY injector. Lets integration tests point the route at a test
 * database and a fake/test Supabase admin client before issuing requests.
 * Production code never calls this. Pass `null` to reset between tests.
 */
let depsOverride: SignupDepsOverride | null = null;
export function setSignupDepsForTests(deps: SignupDepsOverride | null): void {
  depsOverride = deps;
}

function resolveDeps(): SignupDeps {
  if (depsOverride) {
    return {
      supabaseAdmin:
        depsOverride.supabaseAdmin ?? createSupabaseAdminClient(),
      pool: depsOverride.pool ?? getPool(),
    };
  }
  return { supabaseAdmin: createSupabaseAdminClient(), pool: getPool() };
}

organizationsRouter.post(
  '/signup',
  async (req: Request, res: Response, next: NextFunction) => {
    const body = req.body ?? {};
    const input: Partial<SignupInput> = {
      organizationName: body.organization_name,
      email: body.email,
      password: body.password,
    };

    const result = validateSignupInput(input);
    if (!result.ok) {
      return res.status(400).json({
        error: 'Validation failed',
        details: result.details,
      });
    }

    const signupInput: SignupInput = {
      organizationName: String(input.organizationName),
      email: String(input.email),
      password: String(input.password),
    };

    try {
      const created = await createOrganizationAndOwner(
        resolveDeps(),
        signupInput,
      );
      return res.status(201).json({
        organization_id: created.organizationId,
        user_id: created.userId,
        email: created.email,
        api_key: created.apiKey,
      });
    } catch (err) {
      if (err instanceof DuplicateEmailError) {
        return res.status(409).json({ error: 'Email already registered' });
      }
      return next(err);
    }
  },
);

organizationsRouter.post(
  '/regenerate-key',
  requireApiKey,
  rateLimit,
  async (req: Request, res: Response, next: NextFunction) => {
    if (!req.organization) {
      return res.status(500).json({ error: 'Internal error' });
    }
    try {
      const result = await regenerateApiKey(getPool(), req.organization.id);
      return res.status(201).json({ api_key: result.apiKey });
    } catch (err) {
      return next(err);
    }
  },
);

// Silence unused-import warning: client constructor is re-exported for
// callers (tests) that want to build a non-memoized admin client from
// explicit env values rather than the module cache.
export { createClient };