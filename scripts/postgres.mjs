// Runs a real local Postgres (no admin, no install) and applies schema.sql.
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../.pgdata', import.meta.url));
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'n8n', password: 'n8n_local', port: 5433, persistent: true });

if (!fs.existsSync(dir + '/PG_VERSION')) await pg.initialise();
await pg.start();
try { await pg.createDatabase('signals'); } catch { /* already exists */ }

const c = pg.getPgClient('signals');
await c.connect();
await c.query(fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
await c.end();
console.log('POSTGRES READY on localhost:5433 db=signals user=n8n');

const stop = async () => { await pg.stop(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
