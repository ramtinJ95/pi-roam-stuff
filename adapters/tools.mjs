import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const inputSchema = {
  type: 'object',
  properties: { text: { type: 'string', minLength: 1 } },
  required: ['text'],
  additionalProperties: false,
}

export const tools = [
  { name: 'progress', description: 'Report one material milestone, not a result or a question.', inputSchema },
  { name: 'ask', description: 'Ask the human for a decision. Wait for the answer.', inputSchema },
  { name: 'clarify', description: 'Ask the Roam orchestrator for factual context. Never use for decisions or approvals.', inputSchema },
  { name: 'report', description: 'Submit the final outcome, verification and gaps once. Not a progress update.', inputSchema },
]

export async function invoke(callback, name, args, signal) {
  if (!tools.some(tool => tool.name === name) || typeof args?.text !== 'string' ||
      !args.text.trim() || args.text.includes('\0') || Object.keys(args).length !== 1) {
    throw new Error('Expected progress, clarify, ask or report with only a nonempty text field')
  }
  const { HOME, PATH, SHEPHERDR_WORKER_SOCKET, SHEPHERDR_WORKER_TOKEN } = process.env
  if (!isAbsolute(callback ?? '') || !isAbsolute(SHEPHERDR_WORKER_SOCKET ?? '') || !SHEPHERDR_WORKER_TOKEN) {
    throw new Error('Rex Workers capability unavailable; check the worker terminal')
  }
  // No shell, no model credentials. Never forward execFile's error, which includes argv and stderr.
  const { stdout } = await run(callback, [name, args.text], {
    signal, env: { HOME, PATH, SHEPHERDR_WORKER_SOCKET, SHEPHERDR_WORKER_TOKEN },
  }).catch(() => {
    throw new Error('Rex Workers callback failed or was cancelled; check assignment state before continuing')
  })
  const text = stdout.replace(/\r?\n$/, '')
  if (!text.trim() || (name !== 'ask' && name !== 'clarify' && text !== 'ok')) throw new Error('Unconfirmed Rex Workers callback')
  return { content: [{ type: 'text', text }] }
}
