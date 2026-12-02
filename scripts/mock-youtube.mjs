// Mock of YouTube Data API v3 /search for offline and failure tests.
// Modes: ok | quota | ratelimit | error. Switch live by writing the word into mock-mode.txt (repo root)
import http from 'node:http';
import fs from 'node:fs';

const port = 5680;
const videos = [
  ['dQw-au-001', 'Kitchen gadget everyone in Australia is buying', 'Aussie Finds'],
  ['dQw-us-002', 'Top 5 Amazon desk finds under $30', 'Desk Deals US'],
  ['dQw-ca-003', 'This portable blender sold out in Canada', 'Canuck Gadgets'],
  ['dQw-us-004', 'Viral car organiser review (honest)', 'Gadget Lab'],
];

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let fileMode = ''; try { fileMode = fs.readFileSync(new URL('../mock-mode.txt', import.meta.url), 'utf8').trim(); } catch {}
  const mode = u.searchParams.get('mode') || fileMode || process.env.MOCK_MODE || 'ok';
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (!u.pathname.endsWith('/search')) return send(404, { error: { code: 404, message: 'not found' } });
  if (mode === 'quota') return send(403, { error: { code: 403, message: 'The request cannot be completed because you have exceeded your quota.', errors: [{ reason: 'quotaExceeded' }] } });
  if (mode === 'ratelimit') return send(429, { error: { code: 429, message: 'Too many requests', errors: [{ reason: 'rateLimitExceeded' }] } });
  if (mode === 'error') return send(500, { error: { code: 500, message: 'Backend error' } });
  const region = u.searchParams.get('regionCode') || 'US';
  const max = Math.min(+u.searchParams.get('maxResults') || 5, 50);
  const items = videos.slice(0, max).map(([id, title, channel], i) => ({
    kind: 'youtube#searchResult',
    id: { kind: 'youtube#video', videoId: id },
    snippet: { publishedAt: new Date(Date.now() - (i + 1) * 3600e3).toISOString(), title, channelTitle: channel, description: `${title} (${region})` },
  }));
  send(200, { kind: 'youtube#searchListResponse', regionCode: region, pageInfo: { totalResults: items.length, resultsPerPage: max }, items });
}).listen(port, () => console.log(`MOCK YOUTUBE READY on http://localhost:${port}/youtube/v3/search`));
