import pg from 'pg';
const c = new pg.Client({ host: 'localhost', port: 5433, user: 'n8n', password: 'n8n_local', database: 'signals' });
await c.connect();
const q = async (s) => console.table((await c.query(s)).rows);
await q('SELECT id, status, fetched, inserted, duplicates, units_used, left(error, 70) AS error FROM runs ORDER BY id');
await q('SELECT count(*) AS signals, count(DISTINCT external_id) AS unique_ids FROM signals');
await q('SELECT region, query, last_published_at FROM checkpoints ORDER BY 1, 2');
await c.end();
