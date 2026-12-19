// Create an admin account (or reset its password).
//
//   npm run admin:create -- --email someone@hospice.org --name "Their Name"
//   npm run admin:create -- --email someone@hospice.org --remote   # the deployed D1 database
//
// The password is asked for at the prompt and is never echoed or written to disk.

import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { hashPassword } from '../worker/auth/password.ts';
import { executeSql, sql } from './d1.ts';

const { values } = parseArgs({
  options: { email: { type: 'string' }, name: { type: 'string' }, remote: { type: 'boolean', default: false } },
});
if (!values.email) {
  console.error('Usage: npm run admin:create -- --email <email> [--name "<name>"] [--remote]');
  process.exit(1);
}

function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput;
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
      if (s.startsWith(question)) write.call(rl, s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

const password = await askHidden('Password (at least 12 characters): ');
if (password.length < 12) {
  console.error('The password must be at least 12 characters.');
  process.exit(1);
}
if ((await askHidden('Repeat the password: ')) !== password) {
  console.error('The passwords do not match.');
  process.exit(1);
}

const hash = await hashPassword(password);
executeSql(
  `INSERT INTO admin_accounts (email, name, password_hash) VALUES (${sql(values.email)}, ${sql(values.name ?? null)}, ${sql(hash)})
   ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, name = COALESCE(excluded.name, admin_accounts.name);`,
  { remote: values.remote ?? false },
);
console.log(`\nAdmin ${values.email} is ready (${values.remote ? 'deployed' : 'local'} database).`);
