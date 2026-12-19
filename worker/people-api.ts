// People: the admin's CRM view of members. Who signed up, which accounts they connected,
// what they shared and how it went, plus the admin's own notes and tags.

import { z } from 'zod';
import { now } from './db';
import { HttpError, intParam, json, parseWith, readJson, type Router } from './http';
import { listAccounts } from './social/accounts';
import { listShares } from './social/shares';

interface PersonRow {
  id: number;
  name: string;
  email: string;
  tags: string;
  notes: string;
  disabled_at: string | null;
  last_login_at: string | null;
  last_seen_at: string | null;
  created_at: string;
  accounts: string;
  shares: number;
  posts_published: number;
  posts_failed: number;
  last_share_at: string | null;
}

const PEOPLE_SQL = `
  SELECT m.id, m.name, m.email, m.tags, m.notes, m.disabled_at, m.last_login_at, m.last_seen_at, m.created_at,
    (SELECT json_group_array(json_object('network', a.network, 'status', a.status, 'name', a.name, 'handle', a.handle))
       FROM social_accounts a WHERE a.member_id = m.id) AS accounts,
    (SELECT count(*) FROM member_shares s WHERE s.member_id = m.id) AS shares,
    (SELECT count(*) FROM member_share_targets t JOIN member_shares s ON s.id = t.share_id
       WHERE s.member_id = m.id AND t.status = 'posted') AS posts_published,
    (SELECT count(*) FROM member_share_targets t JOIN member_shares s ON s.id = t.share_id
       WHERE s.member_id = m.id AND t.status = 'failed') AS posts_failed,
    (SELECT max(s.created_at) FROM member_shares s WHERE s.member_id = m.id) AS last_share_at
  FROM members m`;

function toPerson(row: PersonRow) {
  const { notes, ...rest } = row;
  return {
    ...rest,
    has_notes: notes.trim().length > 0,
    tags: JSON.parse(row.tags) as string[],
    accounts: JSON.parse(row.accounts) as { network: string; status: string; name: string; handle: string | null }[],
  };
}

const cleanTags = (tags: string[]) => [...new Set(tags.map((t) => t.trim().replace(/\s+/g, ' ')).filter(Boolean))].slice(0, 20);

/** One CSV field, quoted. Leading =, +, - and @ are defused so spreadsheets don't run them as formulas. */
function csvField(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function addPeopleRoutes(router: Router): void {
  router
    .add('GET', '/api/people', async (c) => {
      const r = await c.env.DB.prepare(`${PEOPLE_SQL} ORDER BY m.created_at DESC LIMIT 5000`).all<PersonRow>();
      const people = r.results.map(toPerson);
      const since = new Date(Date.now() - 30 * 86400_000).toISOString();
      const recent = await c.env.DB.prepare(
        `SELECT
           (SELECT count(*) FROM members WHERE created_at > ?1) AS joined_30d,
           (SELECT count(*) FROM member_shares WHERE created_at > ?1) AS shares_30d,
           (SELECT count(*) FROM member_share_targets t JOIN member_shares s ON s.id = t.share_id
              WHERE s.created_at > ?1 AND t.status = 'posted') AS published_30d`,
      )
        .bind(since)
        .first<{ joined_30d: number; shares_30d: number; published_30d: number }>();
      return json({
        people,
        summary: {
          total: people.length,
          connected: people.filter((p) => p.accounts.some((a) => a.status === 'connected')).length,
          ...recent,
        },
      });
    })
    .add('GET', '/api/people/export.csv', async (c) => {
      const r = await c.env.DB.prepare(`${PEOPLE_SQL} ORDER BY m.created_at DESC`).all<PersonRow>();
      const header = ['Name', 'Email', 'Joined', 'Last sign-in', 'Accounts', 'Shares', 'Posts published', 'Posts failed', 'Last share', 'Tags', 'Access', 'Notes'];
      const lines = r.results.map((row) => {
        const p = toPerson(row);
        return [
          p.name,
          p.email,
          p.created_at,
          p.last_login_at,
          p.accounts.map((a) => `${a.network}${a.status === 'connected' ? '' : ' (reconnect)'}`).join('; '),
          p.shares,
          p.posts_published,
          p.posts_failed,
          p.last_share_at,
          p.tags.join('; '),
          p.disabled_at ? 'Off' : 'On',
          row.notes,
        ]
          .map(csvField)
          .join(',');
      });
      return new Response(`\uFEFF${[header.map(csvField).join(','), ...lines].join('\r\n')}\r\n`, {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="people-${now().slice(0, 10)}.csv"`,
          'cache-control': 'no-store',
        },
      });
    })
    .add('GET', '/api/people/:id', async (c) => {
      const id = intParam(c.params.id, 'person');
      const row = await c.env.DB.prepare(`${PEOPLE_SQL} WHERE m.id = ?`).bind(id).first<PersonRow>();
      if (!row) throw new HttpError(404, 'Person not found.');
      const [accounts, shares] = await Promise.all([listAccounts(c.env.DB, id), listShares(c.env.DB, id, { limit: 100 })]);
      return json({ person: { ...toPerson(row), notes: row.notes }, accounts, shares });
    })
    .add('PUT', '/api/people/:id', async (c) => {
      const id = intParam(c.params.id, 'person');
      const input = await readJson(
        c.request,
        parseWith(z.object({ notes: z.string().max(20_000), tags: z.array(z.string().max(40)).max(40), disabled: z.boolean() })),
      );
      const current = await c.env.DB.prepare('SELECT disabled_at FROM members WHERE id = ?').bind(id).first<{ disabled_at: string | null }>();
      if (!current) throw new HttpError(404, 'Person not found.');
      const disabledAt = input.disabled ? (current.disabled_at ?? now()) : null;
      await c.env.DB.batch([
        c.env.DB.prepare('UPDATE members SET notes = ?, tags = ?, disabled_at = ?, updated_at = ? WHERE id = ?').bind(
          input.notes,
          JSON.stringify(cleanTags(input.tags)),
          disabledAt,
          now(),
          id,
        ),
        // Turning access off signs the person out everywhere.
        ...(input.disabled ? [c.env.DB.prepare('DELETE FROM member_sessions WHERE member_id = ?').bind(id)] : []),
      ]);
      return json({ ok: true });
    })
    .add('DELETE', '/api/people/:id', async (c) => {
      const id = intParam(c.params.id, 'person');
      // Cascades to sessions, connected accounts (and their tokens) and share history.
      const r = await c.env.DB.prepare('DELETE FROM members WHERE id = ?').bind(id).run();
      if (!r.meta.changes) throw new HttpError(404, 'Person not found.');
      return json({ ok: true });
    });
}
