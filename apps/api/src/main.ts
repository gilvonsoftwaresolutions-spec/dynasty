import { Logger } from '@nestjs/common';
import { loadConfig, setupObservability } from '@dm/platform';
import { createApp } from './create-app.js';

const config = loadConfig();
const alerter = setupObservability('api', config);
const app = await createApp(config, alerter);
await app.listen(config.API_PORT);
Logger.log(`API health: http://localhost:${config.API_PORT}/api/v1/health`, 'Bootstrap');
