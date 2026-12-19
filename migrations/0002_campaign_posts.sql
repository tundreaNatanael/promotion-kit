-- Promotion Kit: posts written in the post builder.
--
-- One row per post. A post is offered for one or more networks, with one shared
-- text (caption) or a text per network (captions, a JSON object keyed by network).
-- It can carry an uploaded image or video (media_*), and the link found in its
-- text, with the title, description and picture read from the linked page (link_*).

CREATE TABLE campaign_posts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id      INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  position         INTEGER NOT NULL DEFAULT 0,
  networks         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(networks)),
  per_network      INTEGER NOT NULL DEFAULT 0 CHECK (per_network IN (0, 1)),
  caption          TEXT NOT NULL DEFAULT '',
  captions         TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(captions)),
  media_url        TEXT,
  media_type       TEXT CHECK (media_type IS NULL OR media_type IN ('image', 'video')),
  link_url         TEXT,
  link_title       TEXT,
  link_description TEXT,
  link_image       TEXT,
  link_site        TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX campaign_posts_campaign ON campaign_posts(campaign_id, position);
