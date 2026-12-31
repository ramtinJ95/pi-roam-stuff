import { execFile, spawn } from 'node:child_process';
import { lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const privateToMe = info => info.uid === process.getuid() && !(info.mode & 0o077);

function socketPath(path) {
  // Colons would change the meaning of -L, potentially turning it into a TCP forward.
  return typeof path === 'string' && isAbsolute(path) && normalize(path) === path &&
    !path.endsWith('/') && !/[:\x00-\x1f]/.test(path);
}

/** Forward to a bridge via an existing session on an explicit Unix-only Rex server. */
export async function forward({ binary, server, local, remote, label, onExit }) {
  if (typeof binary !== 'string' || !isAbsolute(binary) || binary.includes('\0')) {
    throw new Error('Expected absolute Rex binary path');
  }
  if (onExit !== undefined && typeof onExit !== 'function') {
    throw new Error('Expected an onExit callback');
  }
  if (typeof server !== 'string' || !server.startsWith('unix:///') ||
      !socketPath(server.slice(7)) || /[%?#]/.test(server)) {
    throw new Error('Expected an explicit unix:///path Rex server');
  }
  if (typeof label !== 'string' || !/^\w[\w.:-]*$/.test(label) ||
      /^(default|focus|focused|current)$/i.test(label)) {
    throw new Error('Expected an explicit Rex session label or ID');
  }
  if (!socketPath(local) || !socketPath(remote) || local === remote || remote === server.slice(7)) {
    throw new Error('Expected distinct absolute Unix socket paths');
  }
  const dir = dirname(local);
  const parent = stat(dir);
  if (!parent?.isDirectory() || !privateToMe(parent) || stat(local)) {
    throw new Error('Local path must be unused inside a private directory you own');
  }
  const endpoint = stat(server.slice(7));
  if (!endpoint?.isSocket() || !privateToMe(endpoint)) {
    throw new Error('Expected an existing private Rex server socket you own');
  }

  // No inherited Rex focus, credentials, config, or host aliases.
  const home = mkdtempSync(join(dir, '.rex-'));
  const options = { cwd: home, env: { HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin' } };
  const args = ['--server', server, '--autostart=false', '--timeout=2s', 'forward'];
  const child = spawn(binary, [...args, 'new', '--session', label, '-L', local + ':' + remote],
    { ...options, stdio: 'ignore' });
  let ready = false;
  let stopping = false;
  let failure;
  const closed = new Promise(resolve => {
    child.once('error', error => { failure = error; });
    child.once('close', (code, signal) => {
      failure ??= new Error('Rex forward exited: ' + (code === 3 ? 'session not found' : signal ?? code));
      rmSync(home, { recursive: true, force: true });
      resolve();
      if (ready && !stopping) onExit?.(failure);
    });
  });

  async function cleanup() {
    if (stopping || failure) return closed;
    stopping = true;
    child.kill('SIGINT'); // Rex closes the tunnel block and unlinks its socket.
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    await closed;
    clearTimeout(force);
    if (child.signalCode === 'SIGKILL') {
      throw new Error('Rex forward killed; check for an orphaned block and socket');
    }
  }

  try {
    const deadline = Date.now() + 5000;
    while (!stat(local)?.isSocket()) {
      if (failure) throw failure;
      if (Date.now() >= deadline) throw new Error('Rex forward startup timed out');
      await delay(20);
    }
    // Verify the actual tunnel, without sending a probe into the RPC protocol.
    const { stdout } = await exec(binary, [...args, 'ls', '--session', label, '--json'],
      { ...options, timeout: 3000 });
    if (failure) throw failure;
    ready = JSON.parse(stdout).forwards.some(f => f.direction === 'local' &&
      f.listen === local && f.connect === remote && f.state === 'active');
    if (!ready) throw new Error('Rex tunnel not active');
    return cleanup;
  } catch (error) {
    await cleanup();
    throw error;
  }
}
