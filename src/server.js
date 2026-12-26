import pino from 'pino';
import { createApp } from './app.js';
import { readSecret } from './config.js';
import { createStore } from './store.js';

const logger = pino();
const { env } = process;

const store = createStore(
  {
    host: env.DB_HOST ?? 'localhost',
    database: env.DB_NAME ?? 'shipit',
    user: env.DB_USER ?? 'shipit_app',
    password: readSecret('DB_PASSWORD'),
  },
  logger,
);

const app = createApp({ store, logger, apiKey: readSecret('API_KEY'), version: env.APP_VERSION });
const server = app.listen(Number(env.PORT ?? 3000), () => logger.info('shipit is listening'));

// Docker and Kubernetes send SIGTERM before killing: finish open requests, then exit.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    logger.info({ signal }, 'shutting down');
    setTimeout(() => process.exit(1), 10_000).unref();
    server.close(async () => {
      await store.close();
      process.exit(0);
    });
  });
}
