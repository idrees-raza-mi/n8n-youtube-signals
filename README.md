# n8n YouTube Signals → Postgres

A scheduled **n8n** workflow that searches YouTube by region and keyword and stores new videos in **Postgres**. It skips duplicates, continues from where the last run stopped, and logs every run, including quota and rate-limit failures.

![Workflow](docs/workflow.png)

## What it does

Every 6 hours (or on demand):

1. **Start run**: creates a row in `runs`.
2. **Load checkpoints**: reads the newest video date already stored for each region and keyword.
3. **Build jobs**: makes one search job per region × keyword (US, AU, CA × "amazon finds", "viral gadget"), with `publishedAfter` set from the checkpoint.
4. **YouTube search**: calls the YouTube Data API v3 `search.list`, one request per second, with retries.
5. **Normalize + classify**: turns the API items into clean rows. Failed calls are classified (`quotaExceeded`, `rateLimitExceeded`, HTTP 5xx).
6. **Save + finish run**: one SQL statement inserts the new signals, moves the checkpoints forward and closes the run with its counts.
7. **Any problems?**: sends runs that are not `ok` to an alert branch (connect Slack or email there).

## Guarantees

| Concern | How it's handled |
|---|---|
| Duplicates | `UNIQUE (source, external_id)` + `ON CONFLICT DO NOTHING` |
| Re-fetching old data | A checkpoint for each region and keyword; only newer videos are requested |
| Audit trail | Each row keeps `run_id`, `requested_at` and the raw API item (`raw jsonb`) |
| API failures | Recorded on the run as `rate_limited`, `partial` or `failed`; the workflow never crashes silently |
| Quota | `units_used` is tracked per run (search.list = 100 units) |

## Test results (local mock API)

| Run | Scenario | Status | Fetched | Inserted | Duplicates |
|---|---|---|---|---|---|
| 1 | normal | ok | 24 | 4 | 20 |
| 2 | same data again | ok | 24 | 0 | 24 |
| 3 | quota exceeded | rate_limited | 0 | 0 | 0 |

The mock returns the same 4 videos for every region and keyword, which is why run 1 already has duplicates.

![Successful runs](docs/run-success.png)

## Run it locally

Requirements: Node.js 20+. No Docker and no Postgres install are needed.

```bash
npm install
npm run db      # real Postgres on localhost:5433 (embedded), applies db/schema.sql
npm run mock    # mock YouTube API on localhost:5680 (second terminal)
```

Import into n8n (third terminal):

```bash
cp workflow/credentials.example.json workflow/credentials.json
npx n8n import:credentials --input=workflow/credentials.json
npx n8n import:workflow --input=workflow/youtube-signals.workflow.json
npx n8n start   # http://localhost:5678
```

Open **YouTube product signals -> Postgres** and click **Execute**. Then run `npm run check` to see the runs, signal counts and checkpoints.

**Failure testing:** write `quota`, `ratelimit` or `error` into `mock-mode.txt` in the repo root, run the workflow again, then write `ok` to go back to normal.

**Real YouTube API:** put your key in the **YouTube API key** credential and change the URL in the **YouTube search** node to `https://www.googleapis.com/youtube/v3/search`.

## Files

```
db/schema.sql                         tables: runs, signals, checkpoints
workflow/youtube-signals.workflow.json  importable n8n workflow
workflow/build.mjs                    generates the workflow JSON (readable JS/SQL source)
workflow/credentials.example.json     credential template
scripts/postgres.mjs                  embedded Postgres for local runs
scripts/mock-youtube.mjs              mock of YouTube search.list with failure modes
scripts/check.mjs                     prints runs, signals and checkpoints
```

## License

MIT
