-- Promotion Kit: initial schema.
-- Six content tables from the build plan, plus admin accounts and their sessions.
-- No table holds a supporter's personal data.

CREATE TABLE admin_accounts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id   INTEGER NOT NULL REFERENCES admin_accounts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX admin_sessions_admin ON admin_sessions(admin_id);

CREATE TABLE campaigns (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  message     TEXT NOT NULL,
  landing_url TEXT,
  starts_on   TEXT,
  ends_on     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Approved statistics. The claim text is used word for word and never rewritten.
-- A stat is approved when approved_at is set; only approved stats reach Claude.
CREATE TABLE stats (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id  INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  claim        TEXT NOT NULL,
  value        TEXT NOT NULL,
  source_title TEXT NOT NULL,
  source_url   TEXT,
  approved_by  TEXT,
  approved_at  TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX stats_campaign ON stats(campaign_id);

-- One kit per campaign and audience. Sprint 1 uses the single 'general' audience.
CREATE TABLE kits (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id       INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  audience          TEXT NOT NULL DEFAULT 'general'
                    CHECK (audience IN ('general', 'ambassadors', 'companies', 'influencers')),
  status            TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'approved', 'live')),
  share_code        TEXT NOT NULL UNIQUE,
  generation_status TEXT NOT NULL DEFAULT 'idle'
                    CHECK (generation_status IN ('idle', 'running', 'done', 'failed')),
  generation_error  TEXT,
  workflow_id       TEXT,
  generated_at      TEXT,
  approved_by       TEXT,
  approved_at       TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (campaign_id, audience)
);

-- One generated item. body holds the format's fields as JSON; stat_ids is a JSON
-- array of the stats the item quotes. flag is set when the item needs a human:
-- Claude refused, the reply was cut off or malformed, or it held an unapproved number.
CREATE TABLE kit_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kit_id      INTEGER NOT NULL REFERENCES kits(id) ON DELETE CASCADE,
  section     TEXT NOT NULL
              CHECK (section IN ('Arguments', 'Statistics', 'Social posts', 'Stories', 'Email')),
  format      TEXT NOT NULL
              CHECK (format IN ('talking_points', 'stat_card', 'social_post', 'story', 'email_blurb')),
  position    INTEGER NOT NULL DEFAULT 0,
  body        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(body)),
  stat_ids    TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(stat_ids)),
  image_url   TEXT,
  flag        TEXT CHECK (flag IS NULL OR flag IN ('refused', 'cut_off', 'invalid_output', 'unapproved_number', 'error')),
  flag_detail TEXT,
  edited_at   TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX kit_items_kit ON kit_items(kit_id, section, position);

-- The captions that rotate for one post.
CREATE TABLE caption_variants (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kit_item_id INTEGER NOT NULL REFERENCES kit_items(id) ON DELETE CASCADE,
  text        TEXT NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX caption_variants_item ON caption_variants(kit_item_id, position);

-- One row per tap on the kit page (written from Sprint 2).
CREATE TABLE share_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kit_item_id INTEGER NOT NULL REFERENCES kit_items(id) ON DELETE CASCADE,
  channel     TEXT NOT NULL,
  variant_id  INTEGER REFERENCES caption_variants(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX share_events_item ON share_events(kit_item_id);
