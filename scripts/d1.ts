// Run SQL against the D1 database through Wrangler.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Quote a value as an SQL literal. */
export function sql(value: string | number | boolean | null): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  return `'${value.replace(/'/g, "''")}'`;
}

export function executeSql(statements: string, opts: { remote: boolean }): void {
  const dir = mkdtempSync(join(tmpdir(), 'promotion-kit-'));
  const file = join(dir, 'statements.sql');
  try {
    writeFileSync(file, statements);
    execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', opts.remote ? '--remote' : '--local', `--file=${file}`, '--yes'], {
      stdio: 'inherit',
      env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
