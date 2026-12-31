import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { forward } from './forward.mjs';

const binary = process.env.TRIAL_REX_BINARY;

test('reject implicit targets and non-socket forwards before starting Rex', async () => {
  const dir = mkdtempSync('/tmp/prf.');
  try {
    const options = { binary: '/usr/bin/false', server: 'unix://' + dir + '/rex',
      local: dir + '/local', remote: dir + '/remote', label: 'trial' };
    for (const server of [undefined, 'default', 'focus', 'host', 'unix://host/path',
      'unix:///tmp/x?arg', 'unix:///tmp/x:90', 'unix:///tmp/../x']) {
      await assert.rejects(forward({ ...options, server }), /explicit unix/);
    }
    for (const label of [undefined, 'default', 'focus', '-x']) {
      await assert.rejects(forward({ ...options, label }), /session label/);
    }
    for (const remote of ['relative', 'localhost:3000', '/abs:123', options.local]) {
      await assert.rejects(forward({ ...options, remote }), /socket paths/);
    }
    const shared = mkdtempSync(dir + '/permissions-');
    chmodSync(shared, 0o755);
    await assert.rejects(forward({ ...options, local: shared + '/local' }), /private directory/);
    rmSync(shared, { recursive: true });
    writeFileSync(options.local, 'keep');
    await assert.rejects(forward(options), /unused/);
    assert.deepEqual(readdirSync(dir), ['local']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('real Rex: RPC round trip, cleanup and out-of-band tunnel closure', {
  skip: !binary && 'Set TRIAL_REX_BINARY to an absolute path for the isolated integration test',
}, async () => {
  assert.ok(binary.startsWith('/'));
  const dir = mkdtempSync('/tmp/prf.');
  const server = 'unix://' + dir + '/rex.sock';
  const local = dir + '/local.sock';
  const remote = dir + '/remote.sock';
  const label = 'trial';
  const env = { HOME: dir, TMPDIR: dir, PATH: '/usr/bin:/bin', SHELL: '/bin/sh',
    XDG_CONFIG_HOME: dir, XDG_STATE_HOME: dir, XDG_DATA_HOME: dir,
    XDG_RUNTIME_DIR: dir, XDG_CACHE_HOME: dir, REX_CONFIG: dir + '/init.lua' };
  const args = ['--server', server, '--autostart=false', '--timeout=2s'];
  const rex = async (...command) => (await promisify(execFile)(binary, [...args, ...command],
    { env, cwd: dir, timeout: 5000 })).stdout.trim();
  writeFileSync(env.REX_CONFIG, '');
  const daemon = spawn(binary, [...args, 'server', 'run', '--listen', server, '--no-fs',
    '--restore=false', '--state-dir', dir + '/state', '--config', env.REX_CONFIG],
    { env, cwd: dir, stdio: 'ignore' });
  const stopped = new Promise(resolve => {
    daemon.once('error', resolve);
    daemon.once('close', resolve);
  });
  const rpc = createServer(socket => socket.once('data', data => socket.write('ack:' + data)));
  const exits = [];
  const options = { binary, server, local, remote, label, onExit: e => exits.push(e) };
  let cleanup;
  try {
    for (let i = 0; i < 250 && !existsSync(server.slice(7)); i++) {
      assert.equal(daemon.exitCode, null, 'isolated Rex server failed to start');
      await delay(20);
    }
    assert.ok(existsSync(server.slice(7)), 'isolated Rex server socket not ready');
    await assert.rejects(forward(options), /exited/); // no session; never create one
    assert.equal(existsSync(local), false);
    await assert.rejects(forward({ ...options, binary: dir + '/missing' }), { code: 'ENOENT' });
    const id = await rex('new', label, '--shell=none', '--', '/bin/sleep', '60');
    rpc.listen(remote);
    await once(rpc, 'listening');
    cleanup = await forward(options);
    await assert.rejects(forward(options), /unused/);
    for (const value of ['one', 'two']) {
      const client = connect(local);
      try {
        client.write(value);
        const [result] = await once(client, 'data', { signal: AbortSignal.timeout(3000) });
        assert.equal(result.toString(), 'ack:' + value);
      } finally {
        client.destroy();
      }
    }
    await Promise.all([cleanup(), cleanup()]);
    assert.equal(existsSync(local), false);
    assert.equal(await rex('forward', 'ls', '--session', label, '-q'), '');
    assert.deepEqual(exits, []);

    cleanup = await forward({ ...options, label: id });
    const block = await rex('forward', 'ls', '--session', id, '-q', '--short=false');
    assert.match(block, /^block:[\w-]+$/);
    const live = connect(local);
    try {
      live.write('live');
      await once(live, 'data', { signal: AbortSignal.timeout(3000) });
      const disconnected = new Promise(resolve => live.once('close', resolve));
      live.on('error', error => assert.equal(error.code, 'ECONNRESET'));
      await rex('forward', 'close', '--session', id, block);
      const result = await Promise.race([disconnected, delay(3000, 'timeout', { ref: false })]);
      assert.notEqual(result, 'timeout');
    } finally {
      live.destroy();
    }
    for (let i = 0; i < 150 && !exits.length; i++) await delay(20);
    await cleanup();
    assert.equal(exits.length, 1);
    assert.match(exits[0].message, /exited/);
    assert.equal(existsSync(local), false);
    assert.ok(!readdirSync(dir).some(name => name.startsWith('.rex-')));
  } finally {
    await cleanup?.();
    rpc.close();
    daemon.kill('SIGTERM');
    const force = setTimeout(() => daemon.kill('SIGKILL'), 3000);
    await stopped;
    clearTimeout(force);
    rmSync(dir, { recursive: true, force: true });
  }
});
