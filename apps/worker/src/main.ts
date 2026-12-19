import { Logger } from '@nestjs/common';
import { createApp } from './app.factory.js';
import { loadEnv } from './config/env.js';

const env = loadEnv();
const app = await createApp(env);
await app.listen(env.PORT, env.HOST);
Logger.log(`Worker running; health on http://localhost:${String(env.PORT)}/health`, 'Bootstrap');
