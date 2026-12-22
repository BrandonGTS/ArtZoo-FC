import { defineConfig } from 'prisma/config';
import { astraUrl } from './src/astra-url';

export default defineConfig({
  schema: 'astra/schema.prisma',
  migrations: { path: 'astra/migrations' },
  datasource: { url: process.env.ASTRA_DATABASE_URL ? astraUrl() : '' }
});
