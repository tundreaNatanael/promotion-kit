# Promotion Kit

A ready-to-post supporter kit for a hospice campaign. The hospice enters its campaign message and approved statistics, Claude writes the kit, an admin edits and approves it, and supporters open one link (`/k/:code`) to copy text and download images. No supporter accounts.

This is **Sprint 1**: one `general` audience and five formats, for the TBA campaign. It borrows ideas from ClearView Social but none of its code. The full design is the build plan doc: <https://claude.ai/artifact/UdymjXeTMoYE5q9peq9seF>.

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
| `npm test` | Unit tests: the statistic guardrail and the regenerate-then-flag flow |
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
Worker (worker/index.ts) ──▶ D1 (DB): campaigns, stats, kits, items, captions, admins
       │                 └─▶ R2 (MEDIA): stat card and story PNGs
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

**Claude.** Calls use the official `@anthropic-ai/sdk` with `claude-opus-5-5`, adaptive thinking and effort set explicitly to `medium`. The reply is constrained by one JSON schema per format (Zod schemas in `worker/generate/formats.ts`). Server-side refusal fallback is on (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`): if Claude declines for policy reasons, the API retries on Anthropic's recommended fallback model inside the same request. The stop reason is checked before the reply is read. `refusal`, `max_tokens` and a context overflow are treated as failures, never parsed.

**Statistic guardrail** (`worker/generate/guardrail.ts`, tested in `test/`):

1. Claude only sees approved statistics, as placeholders such as `{{stat:3}}`. It is told never to write a figure itself.
2. The server swaps each placeholder for the approved claim, word for word, plus `(Source: …)`. `{{link}}` becomes the landing URL with UTM tags (`utm_source=promotion-kit`, `utm_medium=supporter-kit`, `utm_campaign=<campaign>`, `utm_content=<audience>`).
3. After the swap, every number left in the text must appear in an approved statistic's claim, value or source title. Otherwise the item fails. "Number" is read broadly: digits (`1,200`, `4.5`, `2nd`, `#Hospice2027`), number words (`seven`, `twenty-five`, `hundred`), quantity words (`half`, `thousands`) and symbols such as `½`. Unknown or malformed placeholders fail too. Digits inside URLs are ignored. The word "one" is not counted.
4. A failed item is regenerated once, with the problems fed back to Claude. If it fails again, it is saved **flagged** with the reason, for manual editing. Refused, cut-off and malformed replies get the same retry, then a flag (with empty fields to fill in).
5. The same check runs when an admin saves an edit. Admins can type `{{stat:N}}` and `{{link}}` too.

**Approval.** A kit can't be approved while generation is running, while any item is flagged, or while a stat card or story has no image. Approving sets the kit `live` and publishes `/k/:code`. A live kit can't be edited or regenerated: unpublish it first, which takes the page down. (`approved` is a valid status, kept for Sprint 2's separate send step.)

**Images.** `worker/images/templates.ts` builds SVG for the stat card (1080×1080) and the story (1080×1920), with the brand colours, a logo mark, the claim and the source line. `@resvg/resvg-wasm` renders it to PNG with the bundled font, and the PNG is stored in R2 under a fresh key on every render. SVG has no line wrapping, so text is wrapped using approximate glyph widths that err on the wide side. Brand values live in `worker/brand.ts`. They are `[SAMPLE]`, as is the font: Inter stands in until the hospice sends its own.

**Admin login.** Accounts are in `admin_accounts` with PBKDF2-SHA256 hashes. Sessions are random tokens in an HttpOnly, SameSite=Lax cookie, with only their SHA-256 stored. Mutating endpoints require a JSON body.

## Project layout

```
migrations/0001_init.sql     D1 schema: the six content tables, admin accounts and sessions
worker/index.ts              Worker entry: /api, /media, static assets
worker/api.ts                JSON API (admin studio + public kit)
worker/generate/             formats, prompts, Claude caller, guardrail, Workflow
worker/images/               SVG templates, resvg rendering, R2 storage
worker/brand.ts              [SAMPLE] colours and logo mark
src/                         React app: login, campaigns, statistics, kit editor, /k/:code
scripts/                     local seed, create-admin
test/                        guardrail and generation-flow tests
```

## For the Wrangler session (deploying)

Wrangler is logged in, and `wrangler.jsonc` pins `account_id` to the personal account (*Tundrea.natanael@gmail.com's Account*). No remote resources exist yet. To deploy:

1. `npx wrangler d1 create promotion-kit`, then put the printed `database_id` in `wrangler.jsonc`. The current all-zeros value is a local placeholder.
2. `npx wrangler d1 migrations apply DB --remote`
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
- Sample brand, logo and font must be replaced with the hospice's assets.
