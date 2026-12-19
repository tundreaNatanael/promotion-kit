// Member endpoints: sign up and sign in, connect social accounts, the feed of live
// posts, and one-click sharing.

import { z } from 'zod';
import { hashPassword, verifyPassword } from './auth/password';
import { currentMember, endMemberSession, startMemberSession } from './auth/session';
import { getPost, kitForCampaign, listPosts, now } from './db';
import { HttpError, intParam, json, parseWith, readJson, type RouteContext, type Router } from './http';
import { checkPost, postVisual, type CampaignPost } from './posts';
import { beginConnect, completeConnect, listAccounts, pendingChoice, pickPending, publicBase } from './social/accounts';
import { isFakeSocial } from './social/fake';
import { NetworkError } from './social/http';
import { isSocialNetwork, planShare, SOCIAL_NETWORKS, type SocialNetwork } from './social/networks';
import { settleShare, startShare } from './social/publish';
import { listShares } from './social/shares';

const email = z.string().trim().toLowerCase().email('Enter a valid email address.').max(200);
const password = z.string().min(8, 'Use at least 8 characters for the password.').max(200);

const requireMember = (c: RouteContext) => {
  if (!c.member) throw new HttpError(401, 'Please sign in.');
  return c.member;
};

/** Which networks members can connect: set up with app credentials, or all of them offline. */
function availableNetworks(env: Env): Record<SocialNetwork, boolean> {
  const fake = isFakeSocial(env);
  const meta = fake || !!(env.FACEBOOK_APP_ID && env.FACEBOOK_APP_SECRET);
  return {
    facebook: meta,
    instagram: meta,
    x: fake || !!(env.X_CLIENT_ID && env.X_CLIENT_SECRET),
    threads: fake || !!(env.THREADS_APP_ID && env.THREADS_APP_SECRET),
  };
}

/** Browser navigation answers: a redirect, with an error shown on the Accounts page. */
const redirect = (location: string) => new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } });
const accountsError = (message: string) => redirect(`/app/accounts?${new URLSearchParams({ error: message })}`);

/** Posts members can share: every finished post of every live kit, newest kit first. */
async function livePosts(db: D1Database): Promise<{ post: CampaignPost; campaign: { id: number; name: string } }[]> {
  const live = await db
    .prepare(
      `SELECT c.id, c.name FROM campaigns c JOIN kits k ON k.campaign_id = c.id
       WHERE k.status = 'live' AND k.audience = 'general' ORDER BY k.approved_at DESC, c.id DESC`,
    )
    .all<{ id: number; name: string }>();
  const lists = await Promise.all(live.results.map((campaign) => listPosts(db, campaign.id)));
  return live.results.flatMap((campaign, i) => lists[i].filter((post) => !checkPost(post).issues.length).map((post) => ({ post, campaign })));
}

export function addMemberRoutes(router: Router): void {
  router
    // --- Sign up and sign in ---------------------------------------------------
    .add(
      'POST',
      '/api/member/signup',
      async (c) => {
        const input = await readJson(
          c.request,
          parseWith(z.object({ name: z.string().trim().min(1, 'Enter your name.').max(120), email, password })),
        );
        const existing = await c.env.DB.prepare('SELECT id FROM members WHERE email = ?').bind(input.email).first();
        if (existing) throw new HttpError(409, 'There is already an account with this email. Sign in instead.');
        const row = await c.env.DB.prepare('INSERT INTO members (email, name, password_hash) VALUES (?, ?, ?) RETURNING id')
          .bind(input.email, input.name, await hashPassword(input.password))
          .first<{ id: number }>();
        const cookie = await startMemberSession(c.env.DB, row!.id, c.request);
        return json({ member: { id: row!.id, email: input.email, name: input.name } }, 201, { 'set-cookie': cookie });
      },
      { auth: false },
    )
    .add(
      'POST',
      '/api/member/login',
      async (c) => {
        const input = await readJson(c.request, parseWith(z.object({ email: z.string().trim().min(1), password: z.string().min(1) })));
        const row = await c.env.DB.prepare('SELECT id, email, name, password_hash, disabled_at FROM members WHERE email = ?')
          .bind(input.email.toLowerCase())
          .first<{ id: number; email: string; name: string; password_hash: string; disabled_at: string | null }>();
        if (!row || !(await verifyPassword(input.password, row.password_hash))) {
          throw new HttpError(401, 'That email and password do not match an account.');
        }
        if (row.disabled_at) throw new HttpError(403, 'This account has been turned off. Contact the campaign team if you think this is a mistake.');
        const cookie = await startMemberSession(c.env.DB, row.id, c.request);
        return json({ member: { id: row.id, email: row.email, name: row.name } }, 200, { 'set-cookie': cookie });
      },
      { auth: false },
    )
    .add('POST', '/api/member/logout', async (c) => json({ ok: true }, 200, { 'set-cookie': await endMemberSession(c.env.DB, c.request) }), {
      auth: false,
    })
    .add(
      'GET',
      '/api/member/me',
      async (c) => {
        const member = await currentMember(c.env.DB, c.request);
        if (member && (!member.last_seen_at || Date.now() - Date.parse(member.last_seen_at) > 3600_000)) {
          await c.env.DB.prepare('UPDATE members SET last_seen_at = ? WHERE id = ?').bind(now(), member.id).run();
        }
        return json({ member: member && { id: member.id, email: member.email, name: member.name }, sample_networks: isFakeSocial(c.env) });
      },
      { auth: false },
    )

    // --- Connected accounts ----------------------------------------------------
    .add(
      'GET',
      '/api/member/accounts',
      async (c) => {
        const member = requireMember(c);
        return json({
          accounts: await listAccounts(c.env.DB, member.id),
          available: availableNetworks(c.env),
          sample_networks: isFakeSocial(c.env),
          callback_base: publicBase(c.env, c.request),
        });
      },
      { auth: 'member' },
    )
    .add(
      'DELETE',
      '/api/member/accounts/:network',
      async (c) => {
        const member = requireMember(c);
        if (!isSocialNetwork(c.params.network)) throw new HttpError(404, 'Unknown network.');
        // The network keeps the app's access until the member removes it there; we forget the token.
        await c.env.DB.prepare('DELETE FROM social_accounts WHERE member_id = ? AND network = ?').bind(member.id, c.params.network).run();
        return json({ accounts: await listAccounts(c.env.DB, member.id) });
      },
      { auth: 'member' },
    )
    // Browser navigation: start connecting, then the network sends the member back to the callback.
    .add(
      'GET',
      '/api/social/connect/:network',
      async (c) => {
        const member = await currentMember(c.env.DB, c.request);
        if (!member) return redirect(`/signin?next=${encodeURIComponent('/app/accounts')}`);
        const network = c.params.network;
        if (!isSocialNetwork(network)) return accountsError('Unknown network.');
        if (!availableNetworks(c.env)[network]) return accountsError(`Connecting ${network === 'x' ? 'X' : network} isn't set up on this site yet.`);
        try {
          return redirect(await beginConnect(c.env, c.request, member.id, network));
        } catch (err) {
          return accountsError(err instanceof NetworkError || err instanceof HttpError ? err.message : 'Could not start connecting.');
        }
      },
      { auth: false },
    )
    .add(
      'GET',
      '/api/social/callback/:network',
      async (c) => {
        const member = await currentMember(c.env.DB, c.request);
        if (!member) return redirect(`/signin?next=${encodeURIComponent('/app/accounts')}`);
        try {
          return redirect(await completeConnect(c.env, c.request, member.id, c.params.network, c.url));
        } catch (err) {
          if (!(err instanceof NetworkError || err instanceof HttpError)) console.error('Connecting failed', err);
          return accountsError(err instanceof NetworkError || err instanceof HttpError ? err.message : 'Connecting failed. Please try again.');
        }
      },
      { auth: false },
    )
    .add(
      'GET',
      '/api/member/pending/:id',
      async (c) => {
        const member = requireMember(c);
        return json(await pendingChoice(c.env, member.id, c.params.id));
      },
      { auth: 'member' },
    )
    .add(
      'POST',
      '/api/member/pending/:id',
      async (c) => {
        const member = requireMember(c);
        const input = await readJson(c.request, parseWith(z.object({ option: z.string().min(1).max(40), also: z.boolean().default(false) })));
        const connected = await pickPending(c.env, member.id, c.params.id, input.option, input.also);
        return json({ connected });
      },
      { auth: 'member' },
    )

    // --- Posts and sharing -----------------------------------------------------
    .add(
      'GET',
      '/api/member/posts',
      async (c) => {
        const member = requireMember(c);
        const [posts, accounts, shares] = await Promise.all([livePosts(c.env.DB), listAccounts(c.env.DB, member.id), listShares(c.env.DB, member.id, { limit: 200 })]);
        const connected = accounts.filter((a) => a.status === 'connected').map((a) => a.network);
        return json({
          accounts,
          posts: posts.map(({ post, campaign }) => ({
            id: post.id,
            campaign,
            link: post.link && { url: post.link.url, title: post.link.title, site: post.link.site, image: post.link.image },
            networks: checkPost(post).texts.map((t) => ({ network: t.network, text: t.text, visual: postVisual(post, t.network) })),
            // What one click would send now, to the networks this member has connected.
            plan: planShare(post, connected).map((t) => ({ network: t.network, problem: t.problem })),
            last_share: shares.find((s) => s.post_id === post.id) ?? null,
          })),
        });
      },
      { auth: 'member' },
    )
    .add(
      'POST',
      '/api/member/posts/:id/share',
      async (c) => {
        const member = requireMember(c);
        const input = await readJson(c.request, parseWith(z.object({ networks: z.array(z.enum(SOCIAL_NETWORKS)).optional() })));
        const post = await getPost(c.env.DB, intParam(c.params.id, 'post'));
        const kit = post ? await kitForCampaign(c.env.DB, post.campaign_id) : null;
        if (!post || kit?.status !== 'live' || checkPost(post).issues.length) throw new HttpError(404, 'This post is no longer available.');

        const accounts = (await listAccounts(c.env.DB, member.id)).filter((a) => a.status === 'connected');
        const targets = planShare(
          post,
          accounts.map((a) => a.network),
          input.networks,
        );
        if (!targets.length) throw new HttpError(409, 'Connect an account for one of the networks this post is written for, then share it.');
        if (targets.every((t) => t.problem)) throw new HttpError(409, targets[0].problem!);

        const running = await c.env.DB.prepare(
          "SELECT id FROM member_shares WHERE member_id = ? AND post_id = ? AND status = 'running' AND created_at > ?",
        )
          .bind(member.id, post.id, new Date(Date.now() - 10 * 60_000).toISOString())
          .first();
        if (running) throw new HttpError(409, 'This post is still being shared. Wait for it to finish.');

        const share = await c.env.DB.prepare('INSERT INTO member_shares (member_id, post_id, campaign_id, base_url) VALUES (?, ?, ?, ?) RETURNING id')
          .bind(member.id, post.id, post.campaign_id, publicBase(c.env, c.request))
          .first<{ id: number }>();
        const shareId = share!.id;
        // A network that can't take the post is recorded as failed straight away, with the reason.
        await c.env.DB.batch(
          targets.map((t) => {
            const account = accounts.find((a) => a.network === t.network)!;
            return c.env.DB.prepare(
              `INSERT INTO member_share_targets (share_id, network, account_id, account_name, text, media_url, media_type, link_url, status, error, finished_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ).bind(
              shareId,
              t.network,
              account.id,
              account.handle ? `@${account.handle}` : account.name,
              t.text,
              t.media?.url ?? null,
              t.media?.type ?? null,
              t.link,
              t.problem ? 'failed' : 'pending',
              t.problem,
              t.problem ? now() : null,
            );
          }),
        );
        const workflowId = await startShare(c.env, c.exec, shareId);
        if (workflowId) await c.env.DB.prepare('UPDATE member_shares SET workflow_id = ? WHERE id = ?').bind(workflowId, shareId).run();
        const [view] = await listShares(c.env.DB, member.id, { shareId });
        return json({ share: view }, 202);
      },
      { auth: 'member' },
    )
    .add(
      'GET',
      '/api/member/shares/:id',
      async (c) => {
        const member = requireMember(c);
        const shareId = intParam(c.params.id, 'share');
        let [view] = await listShares(c.env.DB, member.id, { shareId });
        if (!view) throw new HttpError(404, 'Share not found.');
        if (view.status === 'running') {
          await settleShare(c.env.DB, shareId);
          [view] = await listShares(c.env.DB, member.id, { shareId });
        }
        return json({ share: view });
      },
      { auth: 'member' },
    )
    .add(
      'GET',
      '/api/member/shares',
      async (c) => {
        const member = requireMember(c);
        return json({ shares: await listShares(c.env.DB, member.id, { limit: 100 }) });
      },
      { auth: 'member' },
    );
}
