import { Logger } from '@nestjs/common';
import { createApp } from './app.factory.js';
import { loadEnv } from './config/env.js';

const env = loadEnv();
const app = await createApp(env);
await app.listen(env.PORT, env.HOST);
Logger.log(`API listening on http://localhost:${String(env.PORT)}/v1`, 'Bootstrap');
if (env.SWAGGER_ENABLED) {
  Logger.log(`Swagger UI on http://localhost:${String(env.PORT)}/docs`, 'Bootstrap');
}
