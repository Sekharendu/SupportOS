import { createApp } from './app.js';

const port = process.env.PORT ? Number(process.env.PORT) : 4000;

const app = createApp();

const server = app.listen(port, () => {
  console.log(`SupportOS API listening on port ${port}`);
});

server.on('error', (err) => {
  console.error('Server failed to start', err);
  process.exit(1);
});

export { app, server };