-- Promotion Kit: an image or video per network.
--
-- medias is a JSON object keyed by network, used when a post is customised per
-- network. A key holds that network's own file ({"url": ..., "type": ...}) or null
-- when the network posts without one; a network with no key uses media_url.

ALTER TABLE campaign_posts ADD COLUMN medias TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(medias));
