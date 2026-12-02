// Generates youtube-signals.workflow.json (keeps the JS/SQL readable instead of escaped in JSON)
import fs from 'node:fs';
const PG = { postgres: { id: 'pgSignals001', name: 'Signals Postgres (local)' } };

const buildJobs = `// One job per region x search query. Edit these lists to change coverage.
const REGIONS = ['US', 'AU', 'CA'];
const QUERIES = ['amazon finds', 'viral gadget'];
const LOOKBACK_DAYS = 7;          // first run: how far back to look

const runId = $('Start run').first().json.id;
const checkpoints = {};
for (const c of $('Load checkpoints').all()) {
  if (c.json.region) checkpoints[c.json.region + '|' + c.json.query] = c.json.last_published_at;
}

const jobs = [];
for (const region of REGIONS) for (const query of QUERIES) {
  const last = checkpoints[region + '|' + query];
  // +1s so the newest video from the last run is not fetched again
  const after = last ? new Date(new Date(last).getTime() + 1000)
                     : new Date(Date.now() - LOOKBACK_DAYS * 864e5);
  jobs.push({ json: { run_id: runId, region, query, published_after: after.toISOString(),
                      requested_at: new Date().toISOString() } });
}
return jobs;`;

const normalize = `// Turns raw API responses into clean rows and classifies failures.
const jobs = $('Build jobs').all();
const rows = [], problems = [];
let units = 0;

$input.all().forEach((res, i) => {
  const job = jobs[i].json;
  const code = res.json.statusCode;
  units += 100;                                   // search.list costs 100 quota units
  if (code !== 200) {
    const err = res.json.body?.error || {};
    const reason = err.errors?.[0]?.reason || 'http_' + code;
    problems.push({ region: job.region, query: job.query, code, reason, message: err.message });
    return;
  }
  for (const it of res.json.body.items || []) {
    const id = it.id?.videoId;
    if (!id) continue;                            // skip channels/playlists
    rows.push({
      source: 'youtube', external_id: id,
      url: 'https://www.youtube.com/watch?v=' + id,
      title: it.snippet?.title, channel: it.snippet?.channelTitle,
      region: job.region, query: job.query,
      published_at: it.snippet?.publishedAt, requested_at: job.requested_at,
      raw: it,
    });
  }
});

const limited = problems.some(p => [403, 429].includes(p.code) && /quota|rate/i.test(p.reason));
const status = problems.length === 0 ? 'ok'
             : limited ? 'rate_limited'
             : problems.length === jobs.length ? 'failed' : 'partial';

return [{ json: {
  run_id: jobs[0].json.run_id, status, rows, fetched: rows.length, units,
  problems, error: problems.length ? JSON.stringify(problems) : null,
}}];`;

const saveSql = `WITH data AS (
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(
    source text, external_id text, url text, title text, channel text, region text,
    query text, published_at timestamptz, requested_at timestamptz, raw jsonb)
),
ins AS (
  INSERT INTO signals (source, external_id, url, title, channel, region, query,
                       published_at, requested_at, run_id, raw)
  SELECT source, external_id, url, title, channel, region, query,
         published_at, requested_at, $2::bigint, raw FROM data
  ON CONFLICT (source, external_id) DO NOTHING
  RETURNING 1
),
cp AS (
  INSERT INTO checkpoints (source, region, query, last_published_at)
  SELECT source, region, query, max(published_at) FROM data GROUP BY 1, 2, 3
  ON CONFLICT (source, region, query) DO UPDATE
    SET last_published_at = GREATEST(checkpoints.last_published_at, EXCLUDED.last_published_at),
        updated_at = now()
  RETURNING 1
)
UPDATE runs SET
  finished_at = now(), status = $3, fetched = $4,
  inserted   = (SELECT count(*) FROM ins),
  duplicates = $4 - (SELECT count(*) FROM ins),
  units_used = $5, error = $6
WHERE id = $2::bigint
RETURNING id, status, fetched, inserted, duplicates, units_used, error;`;

const nodes = [
  { name: 'Every 6 hours', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0],
    parameters: { rule: { interval: [{ field: 'hours', hoursInterval: 6 }] } } },
  { name: 'Run manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 200], parameters: {} },
  { name: 'Start run', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [240, 100], credentials: PG,
    parameters: { operation: 'executeQuery', query: 'INSERT INTO runs DEFAULT VALUES RETURNING id;', options: {} } },
  { name: 'Load checkpoints', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [480, 100], credentials: PG,
    alwaysOutputData: true,
    parameters: { operation: 'executeQuery',
      query: "SELECT region, query, last_published_at FROM checkpoints WHERE source = 'youtube';", options: {} } },
  { name: 'Build jobs', type: 'n8n-nodes-base.code', typeVersion: 2, position: [720, 100], parameters: { jsCode: buildJobs } },
  { name: 'YouTube search', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [960, 100],
    credentials: { httpQueryAuth: { id: 'ytApiKey0001', name: 'YouTube API key' } },
    retryOnFail: true, maxTries: 3, waitBetweenTries: 2000,
    parameters: {
      url: 'http://localhost:5680/youtube/v3/search',
      authentication: 'genericCredentialType', genericAuthType: 'httpQueryAuth',
      sendQuery: true,
      queryParameters: { parameters: [
        { name: 'part', value: 'snippet' }, { name: 'type', value: 'video' }, { name: 'order', value: 'date' },
        { name: 'maxResults', value: '25' },
        { name: 'q', value: '={{ $json.query }}' },
        { name: 'regionCode', value: '={{ $json.region }}' },
        { name: 'publishedAfter', value: '={{ $json.published_after }}' },
      ] },
      options: {
        batching: { batch: { batchSize: 1, batchInterval: 1000 } },   // 1 request/second
        response: { response: { fullResponse: true, neverError: true } },
      },
    } },
  { name: 'Normalize + classify', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1200, 100], parameters: { jsCode: normalize } },
  { name: 'Save + finish run', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [1440, 100], credentials: PG,
    parameters: { operation: 'executeQuery', query: saveSql,
      options: { queryReplacement: '={{ [ JSON.stringify($json.rows), $json.run_id, $json.status, $json.fetched, $json.units, $json.error ] }}' } } },
  { name: 'Any problems?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [1680, 100],
    parameters: { conditions: {
      options: { caseSensitive: true, typeValidation: 'loose', version: 2 }, combinator: 'and',
      conditions: [{ id: 'c1', leftValue: '={{ $json.status }}', rightValue: 'ok',
                     operator: { type: 'string', operation: 'notEquals' } }] }, options: {} } },
  { name: 'Alert (plug in Slack/email)', type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [1920, 0], parameters: {} },
  { name: 'Done', type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [1920, 200], parameters: {} },
].map((n, i) => ({ id: 'node-' + (i + 1), ...n }));

const link = (a, b, out = 0) => [a, out, b];
const edges = [
  link('Every 6 hours', 'Start run'), link('Run manually', 'Start run'),
  link('Start run', 'Load checkpoints'), link('Load checkpoints', 'Build jobs'),
  link('Build jobs', 'YouTube search'), link('YouTube search', 'Normalize + classify'),
  link('Normalize + classify', 'Save + finish run'), link('Save + finish run', 'Any problems?'),
  link('Any problems?', 'Alert (plug in Slack/email)', 0), link('Any problems?', 'Done', 1),
];
const connections = {};
for (const [a, out, b] of edges) {
  connections[a] ??= { main: [] };
  connections[a].main[out] ??= [];
  connections[a].main[out].push({ node: b, type: 'main', index: 0 });
}

const wf = { id: 'ytSignals0001', name: 'YouTube product signals -> Postgres', active: false,
  nodes, connections, settings: { executionOrder: 'v1', timezone: 'UTC' }, pinData: {} };
fs.writeFileSync(new URL('./youtube-signals.workflow.json', import.meta.url), JSON.stringify(wf, null, 2));
console.log('written', nodes.length, 'nodes');
