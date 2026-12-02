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
];
