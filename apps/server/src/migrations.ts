/**
 * Schema migrations, applied in order. Never edit a released migration —
 * add a new one. Statements are separated by ";" at the end of a line.
 */
export const MIGRATIONS: string[] = [
  `
CREATE TABLE users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  display_name text NOT NULL,
  guest_imported boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE spaces (
  id text PRIMARY KEY,
  owner_id text NOT NULL REFERENCES users(id),
  module text NOT NULL,
  title text NOT NULL,
  anchor jsonb,
  anchor_lat double precision,
  anchor_lng double precision,
  radius_m real NOT NULL,
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'link', 'public')),
  max_items integer NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX spaces_owner_idx ON spaces (owner_id) WHERE deleted_at IS NULL;

CREATE INDEX spaces_geo_idx ON spaces (anchor_lat, anchor_lng) WHERE deleted_at IS NULL AND anchor_lat IS NOT NULL;

CREATE TABLE space_members (
  space_id text NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('editor', 'contributor', 'viewer')),
  invited_by text REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id)
);

CREATE TABLE space_invites (
  token text PRIMARY KEY,
  space_id text NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('editor', 'contributor', 'viewer')),
  created_by text NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  max_uses integer NOT NULL DEFAULT 20,
  uses integer NOT NULL DEFAULT 0
);

CREATE TABLE placements (
  id text PRIMARY KEY,
  space_id text NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  item_def_id text NOT NULL,
  parent_id text REFERENCES placements(id) ON DELETE SET NULL,
  slot_index integer,
  pos jsonb NOT NULL,
  rot jsonb NOT NULL,
  scale real NOT NULL DEFAULT 1,
  status text NOT NULL CHECK (status IN ('placed', 'stored')),
  state jsonb,
  placed_by text NOT NULL REFERENCES users(id),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX placements_space_idx ON placements (space_id);

CREATE UNIQUE INDEX placements_slot_uniq ON placements (parent_id, slot_index) WHERE status = 'placed' AND slot_index IS NOT NULL;

CREATE TABLE inventory (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_def_id text NOT NULL,
  qty integer NOT NULL CHECK (qty >= 0),
  PRIMARY KEY (user_id, item_def_id)
);

CREATE TABLE wallets (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  currency text NOT NULL,
  balance integer NOT NULL CHECK (balance >= 0),
  PRIMARY KEY (user_id, currency)
);

CREATE TABLE ledger (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  currency text NOT NULL,
  delta integer NOT NULL,
  reason text NOT NULL,
  ref_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX ledger_once_idx ON ledger (user_id, reason, ref_id) WHERE ref_id IS NOT NULL AND reason IN ('signup_bonus', 'ad_reward', 'iap_purchase', 'guest_transfer');

CREATE TABLE entitlements (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  qty integer NOT NULL CHECK (qty >= 0),
  PRIMARY KEY (user_id, kind)
)
`,
  `
CREATE TABLE snapshots (
  id text PRIMARY KEY,
  space_id text REFERENCES spaces(id) ON DELETE SET NULL,
  created_by text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module text NOT NULL,
  title text NOT NULL,
  data jsonb NOT NULL,
  thumb text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX snapshots_space_idx ON snapshots (space_id, created_at DESC)
`,
  `
ALTER TABLE users ADD COLUMN is_admin boolean NOT NULL DEFAULT false;

ALTER TABLE users ADD COLUMN last_geo jsonb;

ALTER TABLE spaces ADD COLUMN hidden_by_admin boolean NOT NULL DEFAULT false;

CREATE TABLE seasons (
  id text PRIMARY KEY,
  title text NOT NULL,
  module text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  closed_at timestamptz
);

INSERT INTO seasons (id, title, module, starts_at, ends_at) VALUES ('newyear-2027', 'Новый год 2027', 'newyear', '2026-12-01T00:00:00+05:00', '2027-01-31T23:59:59+05:00');

CREATE TABLE space_visits (
  space_id text NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id)
);

CREATE TABLE ratings (
  space_id text NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season_id text NOT NULL REFERENCES seasons(id),
  score smallint NOT NULL CHECK (score BETWEEN 1 AND 5),
  source text NOT NULL CHECK (source IN ('onsite', 'remote')),
  weight real NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id, season_id)
);

CREATE INDEX ratings_season_idx ON ratings (season_id, space_id);

CREATE INDEX ratings_user_idx ON ratings (user_id, updated_at);

CREATE TABLE hall_of_fame (
  season_id text NOT NULL REFERENCES seasons(id),
  space_id text NOT NULL,
  owner_id text NOT NULL,
  owner_name text NOT NULL,
  title text NOT NULL,
  rank integer NOT NULL,
  score real NOT NULL,
  votes integer NOT NULL,
  snapshot_id text,
  hidden boolean NOT NULL DEFAULT false,
  PRIMARY KEY (season_id, space_id)
);

CREATE TABLE ad_sessions (
  ymid text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network text NOT NULL,
  zone_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'rewarded', 'rejected')),
  reward integer NOT NULL,
  estimated_price real,
  created_at timestamptz NOT NULL DEFAULT now(),
  rewarded_at timestamptz
);

CREATE INDEX ad_sessions_user_idx ON ad_sessions (user_id, created_at)
`,
  `
CREATE TABLE catalog_items (
  id text PRIMARY KEY,
  module text NOT NULL,
  data jsonb NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX catalog_items_module_idx ON catalog_items (module, sort)
`,
  `
ALTER TABLE catalog_items ADD COLUMN module_rev integer NOT NULL DEFAULT 0
`,
  `
CREATE TABLE tips (
  id bigserial PRIMARY KEY,
  space_id text NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  from_user text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX tips_space_idx ON tips (space_id);

CREATE INDEX tips_sender_idx ON tips (from_user, created_at)
`,
  `
CREATE TABLE events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  anon_id text NOT NULL,
  user_id text,
  name text NOT NULL,
  props jsonb NOT NULL DEFAULT '{}',
  version text
);

CREATE INDEX events_name_at_idx ON events (name, at);

CREATE INDEX events_anon_idx ON events (anon_id, at);

CREATE TABLE client_errors (
  fingerprint text PRIMARY KEY,
  message text NOT NULL,
  stack text,
  url text,
  ua text,
  version text,
  count integer NOT NULL DEFAULT 1,
  players text[] NOT NULL DEFAULT '{}',
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE placements ADD COLUMN created_at timestamptz NOT NULL DEFAULT now()
`,
  `
CREATE TABLE quest_claims (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  quest_id text NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day, quest_id)
)
`,
  `
ALTER TABLE spaces ADD COLUMN room jsonb;

CREATE TABLE room_photos (
  space_id text NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  n integer NOT NULL,
  jpeg bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, n)
)
`,
  `
CREATE TABLE place_prints (
  space_id text NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  n integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('owner', 'crowd')),
  data bytea NOT NULL,
  meta jsonb NOT NULL,
  created_by text REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, n)
);

CREATE INDEX place_prints_crowd_idx ON place_prints (space_id, created_by, created_at DESC)
`,
  `
ALTER TABLE spaces ADD COLUMN cell text;

CREATE INDEX spaces_cell_idx ON spaces (cell) WHERE deleted_at IS NULL AND cell IS NOT NULL
`,
  `
CREATE TABLE space_links (
  a text NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  b text NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  observer text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pose jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (a, b, observer),
  CHECK (a < b)
);

CREATE INDEX space_links_b_idx ON space_links (b)
`,
  `
ALTER TABLE spaces ADD COLUMN place jsonb;

ALTER TABLE spaces ADD COLUMN island text;

CREATE INDEX spaces_island_idx ON spaces (island) WHERE island IS NOT NULL
`,
  // A passer-by's print counts once another player's find agreed with it (prints.ts).
  // Prints kept before this rule stay trusted.
  `
ALTER TABLE place_prints ADD COLUMN confirmed_by text[] NOT NULL DEFAULT '{}';

UPDATE place_prints SET confirmed_by = ARRAY['legacy'] WHERE kind = 'crowd'
`,
  // Which cells of a region have public trees (cells.ts regions): a prefix search on the cell.
  `
CREATE INDEX spaces_cell_prefix_idx ON spaces (cell text_pattern_ops)
  WHERE deleted_at IS NULL AND visibility = 'public' AND anchor IS NOT NULL
`,
];
