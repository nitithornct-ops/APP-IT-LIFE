import { runProductionHealthCheck } from './check-production-health.mjs';

const environment = process.env.TARGET_ENVIRONMENT;
if (!['staging','production'].includes(environment)) throw new Error('TARGET_ENVIRONMENT must be staging or production.');
const prefix = environment.toUpperCase();
await runProductionHealthCheck({ ...process.env, PRODUCTION_WEB_URL: process.env[`${prefix}_WEB_URL`], PRODUCTION_API_URL: process.env[`${prefix}_API_URL`] });
