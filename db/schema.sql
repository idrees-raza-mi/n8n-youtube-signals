-- Social product signals: storage, dedupe and checkpoints
CREATE TABLE IF NOT EXISTS runs (
  id           bigserial PRIMARY KEY,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  status       text NOT NULL DEFAULT 'running',   -- running | ok | rate_limited | failed
  fetched      int  DEFAULT 0,
  inserted     int  DEFAULT 0,
  duplicates   int  DEFAULT 0,
  units_used   int  DEFAULT 0,
  error        text
);

CREATE TABLE IF NOT EXISTS signals (
  id            bigserial PRIMARY KEY,
  source        text NOT NULL,                 -- e.g. youtube
  external_id   text NOT NULL,                 -- platform's own id
  url           text NOT NULL,                 -- canonical link
  title         text,
  channel       text,
  region        text,
  query         text,
  published_at  timestamptz,                   -- platform publish date
  requested_at  timestamptz NOT NULL,          -- when we called the API
  ingested_at   timestamptz NOT NULL DEFAULT now(),
  run_id        bigint REFERENCES runs(id),
  raw           jsonb,                         -- evidence trail: original API item
  CONSTRAINT signals_source_external_uk UNIQUE (source, external_id)
);

CREATE TABLE IF NOT EXISTS checkpoints (
  source             text NOT NULL,
  region             text NOT NULL,
  query              text NOT NULL,
  last_published_at  timestamptz,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, region, query)
);
