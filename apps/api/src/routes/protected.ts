import { Router, type Request, type Response } from 'express';
import { requireApiKey } from '../middleware/api-key-auth.js';
import { rateLimit } from '../middleware/rate-limit.js';

export const protectedRouter = Router();

/**
 * Dummy protected route for manual verification of the auth + rate-limit
 * middleware chain. Returns the organization context extracted from the
 * validated API key.
 */
protectedRouter.get(
  '/whoami',
  requireApiKey,
  rateLimit,
  (req: Request, res: Response) => {
    res.json({
      organization_id: req.organization!.id,
      name: req.organization!.name,
      rate_limit_per_min: req.organization!.rate_limit_per_min,
    });
  },
);