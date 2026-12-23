import 'dotenv/config';
import pg from 'pg';
import { createPlatformApp } from './app.ts';
import { seedPlatformDefaults } from './seed.ts';
import { createMemoryPlatformStore, createPostgresPlatformStore } from './store.ts';

const host = process.env.PLATFORM_HOST || '127.0.0.1';
const port = Number(process.env.PLATFORM_PORT || 4410);
const secretKey =
  process.env.PLATFORM_SECRET_KEY || 'nod-platform-dev-secret-change-in-production-32b';
const domainMcpSecret =
  process.env.PLATFORM_DOMAIN_MCP_SECRET || 'nod-platform-procurement-mcp-secret';
const publicUrl = process.env.PLATFORM_PUBLIC_URL || `http://${host}:${port}`;
const databaseUrl = process.env.PLATFORM_DATABASE_URL;

const store = databaseUrl
  ? await createPostgresPlatformStore(new pg.Pool({ connectionString: databaseUrl }), secretKey)
  : createMemoryPlatformStore(secretKey);

if (process.env.PLATFORM_SKIP_SEED !== 'true') {
  await seedPlatformDefaults(store, {
    baseUrl: publicUrl,
    domainMcpSecret,
  });
}

const app = await createPlatformApp({
  store,
  publicBaseUrl: () => publicUrl,
  domainMcpSecret,
});

await app.listen({ host, port });
console.log(`Nod Assistant Platform listening on ${publicUrl}`);
