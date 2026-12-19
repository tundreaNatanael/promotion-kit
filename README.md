# Promotion Kit

A ready-to-post supporter kit for a hospice campaign. The hospice enters its campaign message and approved statistics, Claude writes the kit, an admin edits and approves it, and supporters open one link (`/k/:code`) to copy text and download images. No supporter accounts.

This is **Sprint 1**: one `general` audience and five formats, for the TBA campaign. It borrows ideas from ClearView Social but none of its code. The full design is the build plan doc: <https://claude.ai/artifact/UdymjXeTMoYE5q9peq9seF>.

Since Sprint 1 it also has a **post builder** (`/admin/campaigns/:id/builder`): an admin writes posts for LinkedIn, Facebook, X, Instagram and Threads, with a preview of each, and they are published with the kit. See [Post builder](#post-builder).

> **Statistics are switched off for now.** `STATISTICS_ENABLED` in `worker/types.ts` is `false`: the admin studio has no statistics section, no statistic reaches Claude or the kit page, and stat cards are hidden. Nothing is deleted; set it to `true` to bring the feature back. The sections below that describe statistics and the guardrail describe the feature as it works when the switch is on. One part still runs while it is off: a number Claude writes during generation is still rejected (regenerated once, then flagged).

> **All data in this repo is `[SAMPLE]`.** The hospice's real TBA message, statistics and brand assets haven't arrived. Every figure in `scripts/sample-data.json` is invented for testing and says so in its own text.

## Run it locally

Needs Node 24 or later; the scripts run TypeScript directly.

```bash
npm install
cp .dev.vars.example .dev.vars        # then put your Claude API key in it (ANTHROPIC_API_KEY=...)
npm run db:migrate                    # create the tables in the local D1 database
npm run db:seed                       # [SAMPLE] campaign, statistics and a local admin
npm run dev                           # builds the web app, then runs `wrangler dev`
```

Open <http://localhost:8787>. Log in as `admin@example.test`; the local password is in `scripts/sample-data.json`. It only exists in your local database.

Get the Claude API key from the Claude Console (<https://platform.claude.com>, Settings → API keys). `.dev.vars` is git-ignored. Restart `npm run dev` after changing it.

**Offline mode.** To try the whole flow without a key or any spend, run `npm run dev -- --var FAKE_CLAUDE:true`. Canned `[SAMPLE]` replies go through the same checks, Workflow, images and approval. The first talking-points reply deliberately includes an invented number, so you can watch the guardrail reject it and regenerate.

| Command | What it does |
|---|---|
| `npm run dev` | Build the React app and run everything under `wrangler dev` on port 8787 |
| `npm run dev:ui` | Vite with hot reload (proxies `/api` and `/media` to a `wrangler dev` you run alongside) |
| `npm test` | Unit tests: the statistic guardrail, the regenerate-then-flag flow, the post rules and link reading |
| `npm run typecheck` | TypeScript for the app, the Worker and the scripts |
| `npm run db:migrate` | Apply `migrations/` to the local D1 database |
| `npm run db:seed` | Add the `[SAMPLE]` data to the local database (local only) |
| `npm run admin:create -- --email you@example.org [--name "Name"] [--remote]` | Create an admin, or reset a password; asks for the password at the prompt |
| `npm run cf-typegen` | Regenerate `worker/worker-configuration.d.ts` after changing `wrangler.jsonc` |

## How it works

```
React app (Vite) ──▶ Workers static assets
       │ /api/*, /media/*
       ▼
Worker (worker/index.ts) ──▶ D1 (DB): campaigns, stats, kits, items, captions, posts, admins
       │                 └─▶ R2 (MEDIA): stat card and story PNGs, post images and videos
       ▼
Workflow GENERATE_KIT ──▶ Claude API (one call per format) ──▶ guardrail ──▶ D1
                     └─▶ resvg (WebAssembly) ──▶ R2
```

**Generation.** `POST /api/campaigns/:id/generate` creates the campaign's kit (with a random 12-character `share_code`) and starts the `GENERATE_KIT` Workflow. The Workflow makes one Claude call per format, in parallel. Each format is its own durable step, retried once on API errors:

| Format | Section | What Claude returns (structured output) |
|---|---|---|
| Talking points | Arguments | 3 one-line arguments |
| Stat card | Statistics | Headline and caption for each approved statistic (up to 6); the image shows the figure, the claim and its source |
| Social post | Social posts | 5 caption variants, plus hashtags |
| Story | Stories | 2 stories: hook, body, button text, and an optional statistic |
| Email blurb | Email | Subject and about 120 words |

Workflows run under `wrangler dev`, so no inline fallback was needed locally. The fallback still exists: if the binding is missing or fails, generation runs in the request's `waitUntil` behind the same interface (`worker/generate/workflow.ts`).

**Claude.** Calls use the official `@anthropic-ai/sdk` with `claude-haiku-5-5` (the `CLAUDE_MODEL` variable in `wrangler.jsonc`; about 1 cent a kit, against about 33 cents on `claude-opus-5-5`), adaptive thinking and effort set explicitly to `medium`. The reply is constrained by one JSON schema per format (Zod schemas in `worker/generate/formats.ts`). For every model except Haiku, server-side refusal fallback is on (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`): if Claude declines for policy reasons, the API retries on Anthropic's recommended fallback model inside the same request. Haiku has no such fallback, so a refusal there is flagged for manual editing. The stop reason is checked before the reply is read. `refusal`, `max_tokens` and a context overflow are treated as failures, never parsed.

**Statistic guardrail** (`worker/generate/guardrail.ts`, tested in `test/`):

1. Claude only sees approved statistics, as placeholders such as `{{stat:3}}`. It is told never to write a figure itself.
2. The server swaps each placeholder for the approved claim, word for word, plus `(Source: …)`. `{{link}}` becomes the landing URL with UTM tags (`utm_source=promotion-kit`, `utm_medium=supporter-kit`, `utm_campaign=<campaign>`, `utm_content=<audience>`).
3. After the swap, every number left in the text must appear in an approved statistic's claim, value or source title. Otherwise the item fails. "Number" is read broadly: digits (`1,200`, `4.5`, `2nd`, `#Hospice2027`), number words in English and Romanian (`seven`, `twenty-five`, `hundred`, `șapte`, `douăzeci și cinci`, `sută`), quantity words (`half`, `thousands`, `jumătate`, `mii`) and symbols such as `½`. Unknown or malformed placeholders fail too. Digits inside URLs are ignored. The word "one" is not counted.
4. A failed item is regenerated once, with the problems fed back to Claude. If it fails again, it is saved **flagged** with the reason, for manual editing. Refused, cut-off and malformed replies get the same retry, then a flag (with empty fields to fill in).
5. The same check runs when an admin saves an edit. Admins can type `{{stat:N}}` and `{{link}}` too.

**Approval.** A kit can't be approved while generation is running, while any item is flagged, while a stat card or story has no image, or while a post in the post builder is unfinished. Approving sets the kit `live` and publishes `/k/:code`. A live kit can't be edited or regenerated: unpublish it first, which takes the page down. (`approved` is a valid status, kept for Sprint 2's separate send step.)

**Images.** `worker/images/templates.ts` builds SVG for the stat card (1080×1080) and the story (1080×1920), with the brand colours, a logo mark, the claim and the source line. `@resvg/resvg-wasm` renders it to PNG with the bundled font, and the PNG is stored in R2 under a fresh key on every render. SVG has no line wrapping, so text is wrapped using approximate glyph widths that err on the wide side. Brand values live in `worker/brand.ts`. They are `[SAMPLE]`, as is the font: Inter stands in until the hospice sends its own.

**Admin login.** Accounts are in `admin_accounts` with PBKDF2-SHA256 hashes. Sessions are random tokens in an HttpOnly, SameSite=Lax cookie, with only their SHA-256 stored. Mutating endpoints require a JSON body.

## Post builder

`/admin/campaigns/:id/builder`, opened from the campaign page. The ideas come from the ClearView Social builder; the code is new.

- **Layout.** The screen follows the ClearView Social collection builder. On the left, one sheet: the campaign, then the posts (each an editor, or a folded row), then a bar with "Close" and "Continue to the kit". On the right, a side panel with two tabs, "Post previews" and "Kit images". The sheet and the panel scroll on their own; on a narrower screen the panel floats over the posts, and on a phone it is a bottom sheet.
- **Posts.** A campaign holds up to 30 posts. Each has its networks (LinkedIn, Facebook, X, Instagram, Threads; the share button in the editor's toolbar picks them), its text, an optional image or video, and an optional link. Posts can be duplicated, removed, and reordered by dragging the handle or with the arrow keys on it. Changes save by themselves.
- **Bulk or per network.** A post starts as a bulk post: one text and one image or video for every network. "Customise per network" turns it into individual network posts, where each network can have its own text and its own image or video, or none. "All" holds what the networks share until they are given their own. "Edit all posts in bulk" goes back and drops what was set per network. The link is shared by the whole post.
- **Links.** Pasting or typing a link reads the page on the server (`worker/link-preview.ts`): title, description, site name and picture from its Open Graph, Twitter or plain HTML tags. The picture is copied into R2. Only public `http(s)` pages on default ports are fetched, with a size and time limit; a page that can't be read still gets a plain card with its host name. "Add the campaign link" inserts the landing URL with its UTM tags.
- **Image or video.** PNG, JPEG, WebP or GIF up to 5 MB; MP4, MOV or WebM up to 90 MB. The file type is checked from the file's first bytes, not its name. A kit image (stat card or story) can be reused as the post's image, from the "Kit images" tab. Per network, an upload or a kit image goes to the network being edited (`?network=x` on the media routes) and is stored as its own file. `/media` answers byte-range requests so video plays and seeks.
- **Previews.** One mock feed post per chosen network, updated as you type, with the character count against each network's limit (X counts every link as 23). They are approximations: the networks change their layouts often and build the link card themselves.
- **Rules** (`worker/posts.ts`, shared by the Worker, the app and the tests). A post is ready when it has a network, each network has text or an image or video, no text is over its network's limit, and Instagram has a picture or video (the link's picture counts). Each network is checked against its own image or video when it has one.
- **Publishing.** Posts go out with the kit. Unfinished posts block approval, posts can't be changed while the kit is live, and `/k/:code` gets a "Posts by network" section where supporters pick a network, copy its text and download its image or video.

## Project layout

```
migrations/0001_init.sql     D1 schema: the six content tables, admin accounts and sessions
migrations/0002_campaign_posts.sql   D1 schema: the post builder's posts
migrations/0003_post_network_media.sql   an image or video per network
worker/index.ts              Worker entry: /api, /media, static assets
worker/api.ts                JSON API (admin studio + public kit)
worker/generate/             formats, prompts, Claude caller, guardrail, Workflow
worker/images/               SVG templates, resvg rendering, R2 storage (post-media.ts: uploads and copies)
worker/posts.ts              post rules: networks, limits, readiness (shared with the app and tests)
worker/link-preview.ts       reads a link's title, description and picture
worker/brand.ts              [SAMPLE] colours and logo mark
src/                         React app: login, campaigns, statistics, kit editor, /k/:code
src/pages/BuilderPage.tsx    post builder; its parts are in src/components/builder/
scripts/                     local seed, create-admin
test/                        guardrail, generation-flow, post-rule and link-reading tests
```

## For the Wrangler session (deploying)

Wrangler is logged in, and `wrangler.jsonc` pins `account_id` to the personal account. No remote resources exist yet. To deploy:

1. `npx wrangler d1 create promotion-kit`, then put the printed `database_id` in `wrangler.jsonc`. The current all-zeros value is a local placeholder.
2. `npx wrangler d1 migrations apply DB --remote`. Run it again after pulling a change that adds a migration: the post builder needs `0002_campaign_posts.sql` and `0003_post_network_media.sql`.
3. Turn on R2 in the dashboard if it isn't on yet, then `npx wrangler r2 bucket create promotion-kit-media`.
4. `npx wrangler secret put ANTHROPIC_API_KEY`
5. `npm run build && npx wrangler deploy`
6. `npm run admin:create -- --email <hospice admin> --remote` for each admin. Don't run `db:seed` against the deployed database.
7. Optional: a custom domain for kit links.

Check the plan before the demo. Rendering a PNG with resvg takes far more than the Free plan's 10 ms of CPU per request, so image rendering (in the Workflow and when an admin saves a stat card or story) needs the **Workers Paid** plan.

## Left for Sprint 2

- Audience profiles and kits per audience (ambassadors, companies, influencers), with at least 4 formats each.
- New formats: LinkedIn page post, Facebook page post, Instagram caption and carousel, X or Threads post, short WhatsApp/SMS message.
- One-tap sharing: Web Share API with files, share links (LinkedIn, Facebook, X, Threads), open-in-email; desktop fallbacks.
- The guided "Share everything" run.
- Caption rotation per visit. Today the kit page shows the first variant, with an "Another wording" button.
- Tap logging into `share_events` (table exists, nothing writes to it yet), a UTM tag per audience, and a report in the admin studio.
- Sending kit links by email (provider not chosen yet; Sprint 1 sends no email) and a QR code per kit.
- Generating from a second campaign message to show it works for any campaign.

## Known limits and open questions

- The guardrail fails *any* number that isn't in an approved statistic, including a year in the campaign name or a phone number in the email blurb. Decide with the hospice whether some numbers (campaign years, phone numbers) should be allowed.
- Image text wrapping is approximate. Very long claims shrink, then get truncated with "…" at the minimum size.
- Images live at unguessable `/media/...` URLs and are served without a login, drafts included.
- No rate limiting on login yet.
- Post builder: text, image and video can differ per network, but the link and its card are one per post, and a network takes one image or video, not several. Posts are written by hand; Claude doesn't draft them yet.
- Reading a link fetches a page the admin chose from the Worker. Pages that need a login or block automated requests give a plain card with no picture.
- Sample brand, logo and font must be replaced with the hospice's assets.
- **Language.** Claude writes in the language of the campaign message (Romanian text gives Romanian kits). Two parts still assume English: the "(Source: …)" the server adds after a statistic, and the "Source:" line on stat card images, are English; and the admin studio and kit page labels are English. The number check knows English and Romanian number words; another language needs its own word list in `worker/generate/guardrail.ts`. A few Romanian words count only in context: "nouă" is not a number in "o nouă campanie" (a new one), "a doua" (the second) and "la sută" (percent) are not, "mie" counts only as "o mie", and "noua" without its "ă" is never counted because it usually means "the new". "Nouă" still counts when it means "to us" ("nouă ne pasă"), so a sentence like that is flagged and regenerated once.
