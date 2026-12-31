import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { prepare } from './index.mjs'

const run = promisify(execFile)
const brief = '--print\n/quit\n$(exit 1) "quoted" & café'
const token = 'fixture-capability'

async function fixture(t, profile) {
  const home = await mkdtemp(join(tmpdir(), 'trial home '))
  t.after(() => rm(home, { recursive: true, force: true }))
  const executable = join(home, 'fake harness.mjs')
  const callback = join(home, "worker's callback.mjs")
  const env = {
    HOME: home, PATH: dirname(process.execPath) + ':/usr/bin:/bin',
    SHEPHERDR_WORKER_SOCKET: join(home, 'worker.sock'), SHEPHERDR_WORKER_TOKEN: token,
    ANTHROPIC_API_KEY: 'fixture-provider',
  }
  await writeFile(executable, `#!/usr/bin/env node
const result = { args: process.argv.slice(2) }
console.log(JSON.stringify(result))
`, { mode: 0o700 })
  await writeFile(callback, `#!/usr/bin/env node
const [name, text] = process.argv.slice(2)
if (process.env.SHEPHERDR_WORKER_TOKEN !== 'fixture-capability' ||
    !process.env.SHEPHERDR_WORKER_SOCKET?.endsWith('/worker.sock') ||
    process.env.ANTHROPIC_API_KEY || process.argv.length !== 4) process.exit(1)
if (text === 'stale') { console.error('private diagnostic'); process.exit(1) }
if (text === 'ambiguous') console.log('pending')
else if (text === 'hold') setInterval(() => {}, 1000)
else console.log(name === 'ask' ? 'answer: ' + text : 'ok')
`, { mode: 0o700 })
  return { profile, executable, taskId: 'trial-1', brief, home, cwd: home, env, callback }
}

for (const profile of ['claude', 'codex', 'agy']) {
  test(profile + ': interactive argv, no shell or secrets', async t => {
    const options = await fixture(t, profile)
    const { command, args, env } = await prepare(options)
    const { stdout } = await run(command, args, { env, cwd: options.cwd, timeout: 5000 })
    const result = JSON.parse(stdout)
    assert.deepEqual(result.args, args)
    assert.ok(args.at(-1).startsWith('Rex Workers assignment trial-1'))
    assert.ok(args.at(-1).endsWith(brief))
    assert.doesNotMatch(JSON.stringify(args), /fixture-capability|fixture-provider|--dangerously|--print"|--approve"/)
    assert.equal(env.HOME, options.home)
    if (profile === 'claude') {
      assert.equal(dirname(env.CLAUDE_CONFIG_DIR), options.home)
      assert.equal(dirname(env.CLAUDE_CODE_TMPDIR), options.home)
      assert.ok(args.includes('--bare') && args.includes('--strict-mcp-config'))
    } else if (profile === 'codex') {
      assert.equal(dirname(env.CODEX_HOME), options.home)
      assert.ok(args.includes('--no-daemon'))
      const config = args.find(arg => arg.startsWith('mcp_servers.rex-workers='))
      assert.ok(config.includes(JSON.stringify(options.callback)))
      assert.ok(config.includes('env_vars=["SHEPHERDR_WORKER_SOCKET","SHEPHERDR_WORKER_TOKEN"]'))
    } else {
      assert.deepEqual(args.slice(0, 2), ['--no-server', '--prompt-interactive'])
      delete env.ANTHROPIC_API_KEY // agy has no provider key mapping
      const result = await run('/bin/sh', ['-c', '"$REX_WORKERS_CALLBACK" ask "$1"', 'sh', brief], { env, cwd: options.cwd })
      assert.equal(result.stdout, 'answer: ' + brief + '\n')
    }
  })
}

test('studio uses native logins, never the demo model, isolated credentials or approval bypass', async t => {
  for (const profile of ['claude', 'codex', 'agy']) {
    const options = await fixture(t, profile)
    options.nativeHome = options.env.HOME = join(options.home, 'operator')
    await assert.rejects(prepare(options), /native profile/)
    delete options.env.ANTHROPIC_API_KEY
    const { args, env } = await prepare(options)
    assert.equal(env.HOME, options.nativeHome)
    for (const k of ['CLAUDE_CONFIG_DIR', 'PI_CODING_AGENT_DIR', 'CODEX_HOME']) assert.equal(env[k], undefined)
    assert.doesNotMatch(JSON.stringify(args), /--bare|credentials_store|--model|--dangerously|--approve"/)
    if (profile === 'claude') assert.ok(args.includes('--strict-mcp-config'))
    if (profile === 'codex') assert.ok(args.includes('--no-daemon'))
    if (profile === 'agy') assert.ok(args.includes('--no-server'))
  }
})

test('stdio: explicit ask/report only, stale failure, cancellation, no shell expansion', { timeout: 5000 }, async t => {
  const options = await fixture(t, 'claude')
  const { args, env } = await prepare(options)
  const { "rex-workers": rexWorkers } = JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers
  for (const [k, ref] of Object.entries(rexWorkers.env)) assert.equal(ref, '${' + k + '}')
  const child = spawn(rexWorkers.command, rexWorkers.args, { cwd: options.cwd, env })
  t.after(() => child.kill())
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const send = (id, method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  const read = async id => {
    const reply = JSON.parse((await lines.next()).value)
    assert.equal(reply.id, id)
    return reply
  }
  const call = (id, name, text) => send(id, 'tools/call', { name, arguments: { text } })
  send(1, 'initialize', { protocolVersion: '2025-06-18' })
  assert.equal((await read(1)).result.protocolVersion, '2025-06-18')
  send(undefined, 'notifications/initialized')
  send(2, 'tools/list')
  assert.deepEqual((await read(2)).result.tools.map(tool => tool.name), ['progress', 'ask', 'clarify', 'report'])
  call(3, 'ask', brief)
  assert.equal((await read(3)).result.content[0].text, 'answer: ' + brief)
  call(4, 'report', 'stale')
  const stale = await read(4)
  assert.equal(stale.result.isError, true)
  assert.doesNotMatch(JSON.stringify(stale), /private diagnostic/)
  call(5, 'report', '  ')
  assert.equal((await read(5)).result.isError, true)
  call('ambiguous', 'report', 'ambiguous')
  assert.equal((await read('ambiguous')).result.isError, true)
  call(6, 'ask', 'hold')
  call(7, 'report', 'premature')
  assert.ok((await read(7)).error)
  send(undefined, 'notifications/cancelled', { requestId: 6 })
  send(8, 'ping')
  assert.deepEqual((await read(8)).result, {})
  call(9, 'report', 'tested')
  assert.equal((await read(9)).result.content[0].text, 'ok')
  child.stdin.end()
})

test('reject invalid launch inputs', async t => {
  const options = await fixture(t, 'claude')
  for (const invalid of [
    { profile: 'pi' }, { profile: 'other' }, { callback: 'relative' }, { brief: 'a\0b' },
    { env: { ...options.env, HOME: '/' } }, { env: { ...options.env, SHEPHERDR_WORKER_TOKEN: '' } },
  ]) await assert.rejects(prepare({ ...options, ...invalid }))
})
