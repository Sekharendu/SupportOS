import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import './types/express.js';
import { healthRouter } from './routes/health.js';
import { organizationsRouter } from './routes/organizations.js';
import { protectedRouter } from './routes/protected.js';

export function createApp(): Express {
  const app = express();

  app.use(express.json());

  app.use('/', healthRouter);
  app.use('/api/v1/organizations', organizationsRouter);
  app.use('/api/v1', protectedRouter);

  // 404 handler
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not Found' });
  });

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: 'Internal Server Error' });
  });

  return app;
}