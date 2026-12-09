import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
assert(process.argv.slice(2).every(arg => ['--freeze', '--check'].includes(arg)), 'Unknown production deploy argument');
const freeze = process.argv.includes('--freeze');
const rootConfigPath = '.cloudflare/output/v1/config.json';
const configPath = '.cloudflare/output/v1/workers/default/worker.config.json';
const workerBundlePath = '.cloudflare/output/v1/workers/default/bundle/index.js';
const rootConfig = JSON.parse(await readFile(rootConfigPath, 'utf8'));
const originalWorkerConfigText = await readFile(configPath, 'utf8');
const c = JSON.parse(originalWorkerConfigText);
assert.equal(c.name, 'todoflare-prod');
assert.equal(rootConfig.settings?.accountId, '8818a1fbe40a0fdc63ec6ab52cb62e3b');
assert.equal(c.env.ENVIRONMENT?.value, 'production');
assert.equal(c.env.AUTH_ORIGIN?.value, 'https://todo.tamesystems.org');
assert.equal(c.env.AUTH_RP_ID?.value, 'todo.tamesystems.org');
assert.equal(c.env.ACCOUNTS?.type, 'kv');
assert.equal(c.env.ACCOUNTS?.id, 'b2a26a39720746e2b67d8a07ee1a2d68');
assert.equal(c.env.AUTH_DB?.type, 'd1');
assert.equal(c.env.AUTH_DB?.id, '6314b61f-579a-474b-88dc-df715faff5fc');
assert.equal(c.env.BACKUPS?.type, 'r2');
assert.equal(c.env.BACKUPS?.name, 'todoflare-backups');
assert.deepEqual(c.domains, ['todo.tamesystems.org']);
assert.equal(c.env.AUTO_BACKUP_ENABLED?.value, 'true');
assert(!c.env.LEGACY_ACCOUNT_MIGRATION_ENABLED);
const workerSource = await readFile(workerBundlePath, 'utf8');
assert(!workerSource.includes('/api/admin/staging/'));
assert(!c.env.AUTH_TEST_BYPASS && !c.env.RATE_LIMIT_DISABLED);
const doBindings = Object.values(c.env).filter(b => b?.type === 'durable-object');
assert(doBindings.length === 5 && doBindings.every(b => b.worker === 'todoflare-prod'));
// Require our production-mode production build provenance, written after a fresh build.
const stamp = JSON.parse(await readFile('dist/production-build.json', 'utf8'));
assert.equal(stamp.environment, 'production');
assert.equal(stamp.authBypass, false);
assert(Object.keys(stamp.hashes).includes(configPath));
for (const [path, hash] of Object.entries(stamp.hashes)) {
  assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'), hash, `Stale production build: ${path}`);
}
if (process.argv.includes('--check')) {
  console.log('Production build, authentication mode and resource isolation verified.');
  process.exit(0);
}
if (!freeze) {
 const checkpoint = JSON.parse(await readFile('.wrangler/production-release-checkpoint.json', 'utf8'));
 assert.equal(checkpoint.verified, true);
 assert.deepEqual(checkpoint.buildHashes, stamp.hashes, 'Verified build artifacts changed');
 assert.equal(checkpoint.configHash, stamp.hashes[configPath]);
 assert.equal(checkpoint.workerHash, stamp.hashes[workerBundlePath]);
 assert(Date.now() - checkpoint.verifiedAt < 60 * 60 * 1000, 'Production verification is stale');
}
console.log(`Deploying production (${freeze ? 'frozen' : 'writable'}).`);
try {
  if (freeze) {
    const frozenConfig = structuredClone(c);
    frozenConfig.env.READ_ONLY_MODE = { type: 'text', value: 'true' };
    await writeFile(configPath, JSON.stringify(frozenConfig));
  }
  const result = spawnSync('pnpm', ['exec', 'cf', 'deploy', '--prebuilt'], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} finally {
  if (freeze) {
    await writeFile(configPath, originalWorkerConfigText);
  }
}
