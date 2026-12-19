-- Promotion Kit: members, their social accounts, and what they share.
--
-- Members sign up themselves (/join), connect their Facebook Page, Instagram,
-- X and Threads accounts, and share the builder's posts with one click. Admins
-- see them in the People list, like a CRM, with notes and tags.

CREATE TABLE members (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  -- CRM fields, edited by admins only.
  notes         TEXT NOT NULL DEFAULT '',
  tags          TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  -- Set when an admin turns off the member's access: no sign-in, no sharing.
  disabled_at   TEXT,
  last_login_at TEXT,
  last_seen_at  TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE member_sessions (
  token_hash TEXT PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX member_sessions_member ON member_sessions(member_id);

-- One connected account per member and network. For Facebook it is a Page the
-- member manages (the API can't post to personal profiles); for Instagram, a
-- professional account linked to one of their Pages. `token` holds the access
-- token, refresh token and expiry as JSON, encrypted with TOKEN_KEY (AES-GCM).
CREATE TABLE social_accounts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id        INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  network          TEXT NOT NULL CHECK (network IN ('facebook', 'instagram', 'x', 'threads')),
  external_id      TEXT NOT NULL,
  name             TEXT NOT NULL,
  handle           TEXT,
  avatar_url       TEXT,
  profile_url      TEXT,
  token            TEXT NOT NULL,
  token_expires_at TEXT,
  status           TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'reauth_required')),
  status_detail    TEXT,
  connected_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (member_id, network)
);

-- A connection in progress: the OAuth state, and the PKCE verifier for X.
CREATE TABLE oauth_states (
  state       TEXT PRIMARY KEY,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  network     TEXT NOT NULL,
  verifier    TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at  TEXT NOT NULL
);

-- After Facebook login, the Pages (or Instagram accounts) the member can pick
-- from. `options` is encrypted like a token, since it holds the Page tokens.
CREATE TABLE social_pending (
  id          TEXT PRIMARY KEY,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  network     TEXT NOT NULL CHECK (network IN ('facebook', 'instagram')),
  options     TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at  TEXT NOT NULL
);

-- One click on "Share everywhere": a post sent to some of the member's networks.
CREATE TABLE member_shares (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  post_id     INTEGER REFERENCES campaign_posts(id) ON DELETE SET NULL,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
  -- Where the networks fetch the post's image or video from.
  base_url    TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'partial', 'failed')),
  workflow_id TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  finished_at TEXT
);
CREATE INDEX member_shares_member ON member_shares(member_id, created_at);
CREATE INDEX member_shares_post ON member_shares(post_id);

-- One network of a share. What was sent is kept, so history survives edits to the post.
CREATE TABLE member_share_targets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  share_id    INTEGER NOT NULL REFERENCES member_shares(id) ON DELETE CASCADE,
  network     TEXT NOT NULL CHECK (network IN ('facebook', 'instagram', 'x', 'threads')),
  account_id  INTEGER REFERENCES social_accounts(id) ON DELETE SET NULL,
  account_name TEXT,
  text        TEXT NOT NULL DEFAULT '',
  media_url   TEXT,
  media_type  TEXT CHECK (media_type IS NULL OR media_type IN ('image', 'video')),
  link_url    TEXT,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'posting', 'posted', 'failed')),
  external_id TEXT,
  url         TEXT,
  error       TEXT,
  started_at  TEXT,
  finished_at TEXT
);
CREATE INDEX member_share_targets_share ON member_share_targets(share_id);
