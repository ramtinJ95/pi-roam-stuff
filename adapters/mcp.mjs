import { createInterface } from 'node:readline'
import { invoke, tools } from './tools.mjs'

// A private stdio transport for one interactive worker. Never open a listener.
const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
let active
function reply(id, payload) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n')
}
function error(id, code, message) {
  reply(id, { error: { code, message } })
}

input.on('line', async line => {
  let request
  try {
    request = JSON.parse(line)
  } catch {
    return error(null, -32700, 'Invalid JSON')
  }
  if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    return error(null, -32600, 'Invalid request')
  }
  const { id, method, params } = request
  if (id === undefined) {
    if (method === 'notifications/cancelled' && active && active.id === params?.requestId) {
      active.controller.abort()
    }
    return
  }
  switch (method) {
    case 'initialize':
      return reply(id, { result: {
        protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'rex-workers', version: '0.1.0' },
      } })
    case 'ping':
      return reply(id, { result: {} })
    case 'tools/list':
      return reply(id, { result: { tools } })
    case 'tools/call': {
      if (active) return error(id, -32600, 'Wait for the current Rex Workers callback')
      const controller = new AbortController()
      active = { id, controller }
      try {
        const result = await invoke(process.argv[2], params?.name, params?.arguments, controller.signal)
        if (!controller.signal.aborted) reply(id, { result })
      } catch (err) {
        if (!controller.signal.aborted) {
          reply(id, { result: { isError: true, content: [{ type: 'text', text: err.message }] } })
        }
      } finally {
        active = undefined
      }
      return
    }
    default:
      return error(id, -32601, 'Unknown method')
  }
})

input.on('close', () => active?.controller.abort())
process.once('SIGTERM', () => input.close())
