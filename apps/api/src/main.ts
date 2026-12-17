import { Logger } from '@nestjs/common';
import { loadConfig } from '@dm/platform';
import { createApp } from './create-app.js';

const config = loadConfig();
const app = await createApp(config);
await app.listen(config.API_PORT);
Logger.log(`API health: http://localhost:${config.API_PORT}/api/v1/health`, 'Bootstrap');
