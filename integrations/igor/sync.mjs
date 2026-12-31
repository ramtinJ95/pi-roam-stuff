import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, renameSync, rmSync,
} from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { dependencies } from './dependencies.mjs';
import pin from './upstream.json' with { type: 'json' };

const ids = [
  'bots', 'feed', 'vault', 'agent-comms', 'ask', 'cards',
  'routines', 'guardian', 'better-skills-tool', 'subdir-agents', 'codex-provider', 'codex-conversion',
];
const repo = 'https://github.com/IgorWarzocha/howaboua-agent-stuff.git';
const roam = '/Applications/Pi Roam.app/Contents/Resources/runtime/pi-roam/node_modules/@earendil-works/pi-roam';
const root = import.meta.dirname;
const cache = join(root, '.cache');
const gitDir = join(cache, 'source.git');
const staged = join(root, 'staged');
const command = process.argv[2] ?? 'stage';
assert(['stage', 'check', 'update'].includes(command) && process.argv.length <= 3,
  'Usage: node sync.mjs [stage|check|update]');
assert(process.platform === 'darwin' && process.arch === 'arm64' && process.version === 'v26.15.1',
  'Use the bundled Node from Pi Roam 1.12.0 on Apple Silicon');
assert(pin.branch === 'dev' && /^[a-f0-9]{40}$/.test(pin.commit));
process.umask(0o077);
const tmp = mkdtempSync('/private/tmp/igor-');
const env = {
  HOME: tmp, TMPDIR: tmp, PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0', BUN_INSTALL_CACHE_DIR: join(tmp, 'bun-cache'), DO_NOT_TRACK: '1',
};
const run = (file, args, options = {}) => execFileSync(file, args, {
  env, cwd: tmp, timeout: 120000, maxBuffer: 64 * 1024 * 1024, ...options,
});
const git = (...args) => run('git', [
  '-c', 'credential.helper=', '-c', 'core.hooksPath=/dev/null', '--git-dir=' + gitDir, ...args,
]);
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const sandbox = [
  '-p', '(version 1)(allow default)(deny network*)(deny file-read-data (subpath "/Users") ' +
    '(subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp"))' +
    '(allow file-read-data (subpath "' + tmp + '"))(deny file-write*)' +
    '(allow file-write* (subpath "' + tmp + '") (literal "/dev/null"))',
];
function offline(file, args, cwd) {
  run('sandbox-exec', [...sandbox, file, ...args], {cwd, stdio: 'inherit'});
}

function fetchCommit(commit) {
  mkdirSync(cache, {recursive: true});
  assert(lstatSync(cache).isDirectory());
  if (!existsSync(gitDir)) run('git', ['init', '--bare', '-q', gitDir]);
  assert(lstatSync(gitDir).isDirectory());
  const object = run('git', ['--git-dir=' + gitDir, 'cat-file', '--batch-check'], {input: commit + '\n'});
  if (object.toString().includes(' missing'))
    git('fetch', '--depth=1', '--no-tags', repo, commit);
  assert.equal(git('rev-parse', commit + '^{commit}').toString().trim(), commit);
}

function checkout() {
  const dir = join(tmp, 'checkout');
  mkdirSync(dir);
  const paths = ['bun.lock', 'shared', 'pi/extensions/codex-wire/src',
    'roam/scripts/codex-transport.ts', 'roam/scripts/codex-metadata.ts',
    ...Object.keys(pin.reviewedScripts).filter(p => !p.startsWith('roam/plugins/')),
    ...ids.map(id => 'roam/plugins/' + id)];
  // Only immutable commits are built. No checkout hooks, worktree or submodules.
  fetchCommit(pin.commit);
  const files = git('ls-tree', '-r', '-z', pin.commit, '--', ...paths).toString().split('\0');
  for (const file of files) {
    if (file) assert(/^100(644|755) blob /.test(file), 'Non-file in Git tree');
  }
  run('tar', ['-xf', '-', '-C', dir], { input: git('archive', pin.commit, '--', ...paths) });
  for (const [file, hash] of Object.entries(pin.reviewedScripts))
    assert.equal(digest(join(dir, file)), hash, 'Review changed build code: ' + file);
  return dir;
}

function bunBinary() {
  const tgz = join(cache, 'bun-1.5.0.tgz');
  const bun = join(tmp, 'bun');
  const archive = existsSync(tgz) ? tgz : join(tmp, 'bun.tgz');
  if (!existsSync(tgz)) {
    assert(pin.bun.url.startsWith('https://registry.npmjs.org/@oven/'));
    run('curl', ['-qfsS', '--max-time', '90', '--output', archive, pin.bun.url]);
  }
  assert.equal(createHash('sha512').update(readFileSync(archive)).digest('base64'), pin.bun.sha512);
  if (archive !== tgz) copyFileSync(archive, tgz);
  run('tar', ['-xzf', archive, '--strip-components', '2', 'package/bin/bun']);
  chmodSync(bun, 0o700);
  return bun;
}

function prepare(out) {
  const source = checkout();
  const bun = bunBinary();
  for (const id of ids) {
    const dir = join(source, 'roam/plugins', id);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json')));
    if (pkg.files.includes('shared')) {
      offline(process.execPath, ['--permission', '--allow-fs-read=' + source, '--allow-fs-write=' + dir,
        join(source, 'scripts/sync-shared.mjs')], dir);
    }
    if (pkg.dependencies || id === 'cards') {
      const work = join(tmp, id);
      dependencies(source, id, work);
      run(bun, ['install', '--ignore-scripts', '--frozen-lockfile', '--linker', 'hoisted',
        '--backend', 'copyfile', '--no-progress'], {cwd: work, stdio: 'inherit'});
      renameSync(join(work, 'node_modules'), join(dir, 'node_modules'));
      rmSync(join(dir, 'node_modules/.bin'), {recursive: true, force: true});
    }
    if (id === 'cards' || id === 'codex-provider') {
      const build = id === 'cards' ? 'build-cards.mjs' : 'build-codex-transport.mjs';
      offline(bun, ['--no-install', '--no-env-file', join(source, 'roam/scripts', build)], dir);
    }
    // Mirror npm's package allow-list, not Git ignores. Cards only needs its
    // OpenUI build output; don't ship its build dependencies.
    const include = ['README.md', 'LICENSE', 'package.json', ...pkg.files];
    if (pkg.dependencies) include.push('node_modules');
    for (const entry of readdirSync(dir)) {
      if (include.some(pattern => matchesGlob(entry, pattern) || pattern.startsWith(entry + '/')))
        cpSync(join(dir, entry), join(out, id, entry), {recursive: true});
    }
  }
}

function treeHash(dir) {
  assert(lstatSync(dir).isDirectory(), 'Expected real directory ' + dir);
  const hash = createHash('sha256').update(pin.commit + '\0');
  function walk(prefix) {
    for (const entry of readdirSync(join(dir, prefix)).sort()) {
      const name = join(prefix, entry);
      const file = join(dir, name);
      const type = lstatSync(file);
      assert(type.isDirectory() || type.isFile(), 'Unexpected link or special file: ' + file);
      hash.update(name + '\0');
      if (type.isDirectory()) walk(name);
      else hash.update(digest(file));
    }
  }
  walk('');
  return hash.digest('hex');
}

function main() {
  if (command === 'update') {
    const ref = run('git', ['-c', 'credential.helper=', 'ls-remote', '--exit-code', repo, 'refs/heads/dev'])
      .toString().split('\t')[0];
    assert.match(ref, /^[a-f0-9]{40}$/);
    console.log('pinned:', pin.commit, '\ndev:   ', ref);
    if (ref !== pin.commit) {
      fetchCommit(pin.commit);
      fetchCommit(ref);
      console.log(git('diff', '--no-ext-diff', '--shortstat', pin.commit, ref, '--',
        'bun.lock', 'scripts', 'roam', 'shared', 'pi/extensions/codex-wire').toString().trim());
      console.log('Candidate in .cache/source.git. Review before changing upstream.json. No plugins replaced.');
      process.exitCode = 2;
    }
    return;
  }
  const out = join(tmp, 'plugins');
  const existing = Boolean(lstatSync(staged, {throwIfNoEntry: false}));
  if (!existing && command === 'check') throw Error('Run sync.mjs stage before checking');
  if (existing) {
    assert.equal(treeHash(staged), pin.stagedSha256, 'Staging drift; refusing to overwrite');
    cpSync(staged, out, {recursive: true});
  } else {
    prepare(out);
  }
  const files = treeHash(out);
  assert.equal(files, pin.stagedSha256, 'Unexpected package contents; review before updating stagedSha256');
  copyFileSync(join(root, 'check.mjs'), join(tmp, 'check.mjs'));
  offline(process.execPath, [join(tmp, 'check.mjs'), out, roam, ...ids], tmp);
  if (!existing) {
    const publish = mkdtempSync(join(cache, 'prepared-'));
    try {
      cpSync(out, publish, {recursive: true});
      assert.equal(treeHash(publish), files);
      renameSync(publish, staged);
    } finally {
      rmSync(publish, {recursive: true, force: true});
    }
  }
  for (const id of ids) console.log(join(staged, id));
}

try { main(); } finally { rmSync(tmp, {recursive: true, force: true}); }
