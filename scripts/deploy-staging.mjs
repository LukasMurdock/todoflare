import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
assert(process.argv.slice(2).every(arg => ['--freeze', '--check'].includes(arg)), 'Unknown staging deploy argument');
const freeze = process.argv.includes('--freeze');
const rootConfigPath = '.cloudflare/output/v1/config.json';
const configPath = '.cloudflare/output/v1/workers/default/worker.config.json';
const rootConfig = JSON.parse(await readFile(rootConfigPath, 'utf8'));
const originalWorkerConfigText = await readFile(configPath, 'utf8');
const c = JSON.parse(originalWorkerConfigText);
assert.equal(c.name, 'todoflare-staging');
assert.equal(rootConfig.settings?.accountId, '8818a1fbe40a0fdc63ec6ab52cb62e3b');
assert.equal(c.env.ENVIRONMENT?.value, 'staging');
assert.equal(c.env.AUTH_ORIGIN?.value, 'https://staging.todo.tamesystems.org');
assert.equal(c.env.AUTH_RP_ID?.value, 'staging.todo.tamesystems.org');
assert.equal(c.env.ACCOUNTS?.type, 'kv');
assert.equal(c.env.ACCOUNTS?.id, '000084374c0d46949985ce0331cd67bd');
assert.equal(c.env.AUTH_DB?.type, 'd1');
assert.equal(c.env.AUTH_DB?.id, 'b978ef4f-261e-45ba-bba0-c008136e51ef');
assert.equal(c.env.BACKUPS?.type, 'r2');
assert.equal(c.env.BACKUPS?.name, 'todoflare-backups-staging');
assert.deepEqual(c.domains, ['staging.todo.tamesystems.org']);
assert(!c.env.AUTH_TEST_BYPASS && !c.env.RATE_LIMIT_DISABLED);
const doBindings = Object.values(c.env).filter(b => b?.type === 'durable-object');
assert(doBindings.length === 5 && doBindings.every(b => b.worker === 'todoflare-staging'));
// Require our production-mode staging build provenance, written after a fresh build.
const stamp = JSON.parse(await readFile('dist/staging-build.json', 'utf8'));
assert.equal(stamp.environment, 'staging');
assert.equal(stamp.authBypass, false);
assert(Object.keys(stamp.hashes).includes(configPath));
for (const [path, hash] of Object.entries(stamp.hashes)) {
  assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'), hash, `Stale staging build: ${path}`);
}
if (process.argv.includes('--check')) {
  console.log('Staging build, authentication mode and resource isolation verified.');
  process.exit(0);
}
console.log(`Deploying isolated staging (${freeze ? 'frozen' : 'writable'}).`);
try {
  if (freeze) {
    const frozenConfig = structuredClone(c);
    frozenConfig.env.READ_ONLY_MODE = { type: 'text', value: 'true' };
    await writeFile(configPath, JSON.stringify(frozenConfig));
  }
  const result = spawnSync('pnpm', ['exec', 'cf', 'deploy', '--prebuilt', '--mode', 'staging'], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} finally {
  if (freeze) {
    await writeFile(configPath, originalWorkerConfigText);
  }
}
