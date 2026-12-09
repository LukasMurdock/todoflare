import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const result = spawnSync('pnpm', ['exec', 'cf', 'build', '--mode', 'staging'], {
  stdio: 'inherit', env: { ...process.env, TODOFLARE_E2E: 'false', VITE_E2E_REPLAY_CONTROL: 'false' },
});
if (result.status !== 0) {process.exit(result.status ?? 1);}
const hashes = {};
for (const file of ['.cloudflare/output/v1/config.json', '.cloudflare/output/v1/workers/default/worker.config.json']) {
  hashes[file] = createHash('sha256').update(await readFile(file)).digest('hex');
}
for (const root of ['.cloudflare/output/v1/workers/default/bundle', '.cloudflare/output/v1/workers/default/assets']) {
  for (const relative of await readdir(root, { recursive: true })) {
    if (!/\.(js|json|html|css)$/.test(relative)) {continue;}
    const path = `${root}/${relative}`;
    hashes[path] = createHash('sha256').update(await readFile(path)).digest('hex');
  }
}
await mkdir('dist', { recursive: true });
await writeFile('dist/staging-build.json', JSON.stringify({ environment: 'staging', authBypass: false, hashes }));
