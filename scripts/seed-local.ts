// Seed the LOCAL database with [SAMPLE] data: a local admin, a member, a campaign and its
// statistics. Every figure is invented for testing. Never run this against the
// deployed database; use scripts/create-admin.ts for real accounts.
//
//   npm run db:seed

import { readFileSync } from 'node:fs';
import { hashPassword } from '../worker/auth/password.ts';
import { executeSql, sql } from './d1.ts';

interface SampleData {
  devAdmin: { email: string; name: string; password: string };
  devMember: { email: string; name: string; password: string };
  campaign: { name: string; message: string; landing_url: string | null; starts_on: string | null; ends_on: string | null };
  stats: { claim: string; value: string; source_title: string; source_url: string | null; approved: boolean }[];
}

const data = JSON.parse(readFileSync(new URL('./sample-data.json', import.meta.url), 'utf8')) as SampleData;
const { devAdmin, devMember, campaign, stats } = data;
const campaignId = `(SELECT id FROM campaigns WHERE name = ${sql(campaign.name)} ORDER BY id LIMIT 1)`;

const statements = [
  `INSERT OR IGNORE INTO admin_accounts (email, name, password_hash)
   VALUES (${sql(devAdmin.email)}, ${sql(devAdmin.name)}, ${sql(await hashPassword(devAdmin.password))});`,
  `INSERT OR IGNORE INTO members (email, name, password_hash, tags)
   VALUES (${sql(devMember.email)}, ${sql(devMember.name)}, ${sql(await hashPassword(devMember.password))}, '["sample"]');`,
  `INSERT INTO campaigns (name, message, landing_url, starts_on, ends_on)
   SELECT ${sql(campaign.name)}, ${sql(campaign.message)}, ${sql(campaign.landing_url)}, ${sql(campaign.starts_on)}, ${sql(campaign.ends_on)}
   WHERE NOT EXISTS (SELECT 1 FROM campaigns WHERE name = ${sql(campaign.name)});`,
  ...stats.map(
    (s) => `INSERT INTO stats (campaign_id, claim, value, source_title, source_url, approved_by, approved_at)
   SELECT ${campaignId}, ${sql(s.claim)}, ${sql(s.value)}, ${sql(s.source_title)}, ${sql(s.source_url)},
          ${s.approved ? sql('[SAMPLE] seed') : 'NULL'}, ${s.approved ? "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')" : 'NULL'}
   WHERE NOT EXISTS (SELECT 1 FROM stats WHERE campaign_id = ${campaignId} AND claim = ${sql(s.claim)});`,
  ),
];

executeSql(statements.join('\n'), { remote: false });
console.log(
  `\nSeeded the local database. Admin: ${devAdmin.email} at /login. Member: ${devMember.email} at /signin. Passwords are in scripts/sample-data.json.`,
);
