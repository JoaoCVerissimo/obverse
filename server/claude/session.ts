/**
 * Runs one bounded Claude agent and returns validated JSON.
 *
 * The Agent SDK is used because the same code works with either credential:
 *  - "plan":    the Claude Code login already on this computer (your own use only)
 *  - "api-key": a Claude Console key, billed to its owner
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { query, type McpSdkServerConfigWithInstance, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { RunInfo } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import type { Settings } from '../settings.ts'

export const MODEL = process.env.OBVERSE_MODEL ?? 'claude-opus-5-6'

export type Content = SDKUserMessage['message']['content']

export interface ToolCall {
  name: string
  input: Record<string, unknown>
}

export interface AgentRequest<T> {
  settings: Settings
  system: string
  content: Content
  schema: z.ZodType<T>
  /** Built-in tools to allow. Everything else is switched off. */
  webTools?: ('WebSearch' | 'WebFetch')[]
  tools?: { server: McpSdkServerConfigWithInstance; names: string[] }
  effort?: 'low' | 'medium' | 'high'
  maxTurns: number
  signal: AbortSignal
  onToolCall?: (name: string, input: Record<string, unknown>) => void
  /** Receives the raw text of every tool result and the call it answers, so prices can be traced to a page. */
  onToolText?: (text: string, call: ToolCall | undefined) => void
}

export interface AgentResult<T> {
  output: T
  run: RunInfo
}

/** An empty folder, so the agent has no project files around it. */
const WORK_DIR = join(tmpdir(), 'obverse-agent')

/**
 * Only what the Claude process needs. Passing the whole environment would let a
 * stray ANTHROPIC_API_KEY bill an API account while the app says "plan".
 */
function agentEnvironment(settings: Settings): Record<string, string | undefined> {
  const keep = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM', 'CLAUDE_CONFIG_DIR', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS']
  const env: Record<string, string | undefined> = Object.fromEntries(keep.map((name) => [name, process.env[name]]))
  env.CLAUDE_AGENT_SDK_CLIENT_APP = 'obverse/0.1'
  if (settings.billing === 'api-key') env.ANTHROPIC_API_KEY = settings.anthropicKey ?? undefined
  return env
}

async function* once(content: Content): AsyncGenerator<SDKUserMessage> {
  yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null }
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((block) => (block && typeof block === 'object' && 'text' in block ? String(block.text) : '')).join('\n')
}

export async function runAgent<T>(request: AgentRequest<T>): Promise<AgentResult<T>> {
  const { settings } = request
  if (settings.billing === 'api-key' && !settings.anthropicKey) {
    throw new UserError('No Claude API key is saved.', { hint: 'Add one in Settings, or switch to your Claude plan.', status: 401 })
  }
  mkdirSync(WORK_DIR, { recursive: true })

  const abortController = new AbortController()
  const stop = () => abortController.abort()
  if (request.signal.aborted) stop()
  request.signal.addEventListener('abort', stop, { once: true })

  const started = Date.now()
  const webTools = request.webTools ?? []
  const calls = new Map<string, ToolCall>()
  let stderr = ''
  try {
    const stream = query({
      prompt: once(request.content),
      options: {
        model: MODEL,
        effort: request.effort ?? 'medium',
        systemPrompt: request.system,
        cwd: WORK_DIR,
        env: agentEnvironment(settings),
        abortController,
        maxTurns: request.maxTurns,
        outputFormat: { type: 'json_schema', schema: z.toJSONSchema(request.schema, { target: 'draft-7' }) as Record<string, unknown> },
        // Nothing from this computer's Claude Code setup: no hooks, plugins, memory or connectors.
        settingSources: [],
        strictMcpConfig: true,
        persistSession: false,
        tools: webTools,
        mcpServers: request.tools ? { coin: request.tools.server } : {},
        allowedTools: [...webTools, ...(request.tools?.names.map((name) => `mcp__coin__${name}`) ?? [])],
        // Numista's pages refuse automated visits. Its API is used instead, with the owner's key.
        disallowedTools: ['WebFetch(domain:numista.com)', 'WebFetch(domain:en.numista.com)', 'WebFetch(domain:fr.numista.com)'],
        permissionMode: 'dontAsk',
        stderr: (data) => {
          stderr = (stderr + data).slice(-4000)
        },
      },
    })

    for await (const message of stream) {
      if (message.type === 'assistant') {
        if (message.error) throw claudeError(message.error, settings)
        for (const block of message.message.content) {
          if (block.type !== 'tool_use') continue
          const call = { name: block.name.replace('mcp__coin__', ''), input: block.input as Record<string, unknown> }
          calls.set(block.id, call)
          request.onToolCall?.(call.name, call.input)
        }
      } else if (message.type === 'user' && Array.isArray(message.message.content)) {
        for (const block of message.message.content) {
          if (block.type === 'tool_result') request.onToolText?.(textOf(block.content), calls.get(block.tool_use_id))
        }
      } else if (message.type === 'result') {
        if (message.subtype !== 'success') {
          if (message.subtype === 'error_max_turns') throw new UserError('The agent took too many steps without reaching an answer.', { hint: 'Try sharper photos on a plain background.', status: 502 })
          throw new UserError('Claude could not finish this coin.', { hint: message.errors[0], status: 502 })
        }
        if (message.is_error) throw new UserError('Claude could not finish this coin.', { hint: message.result, status: 502 })
        const parsed = request.schema.safeParse(message.structured_output)
        if (!parsed.success) throw new UserError('Claude answered in an unexpected form.', { hint: 'Try again. This is usually a one-off.', status: 502 })
        return {
          output: parsed.data,
          run: { model: MODEL, billing: settings.billing, seconds: Math.round((Date.now() - started) / 1000), apiCostUsd: message.total_cost_usd, turns: message.num_turns },
        }
      }
    }
    throw new UserError('Claude stopped without an answer.', { status: 502 })
  } catch (error) {
    if (request.signal.aborted) throw new UserError('Stopped.', { status: 409 })
    if (error instanceof UserError) throw error
    console.error('[claude]', error, stderr)
    throw new UserError('Claude could not be started.', { hint: error instanceof Error ? error.message : undefined, status: 502 })
  } finally {
    request.signal.removeEventListener('abort', stop)
  }
}

function claudeError(kind: string, settings: Settings): UserError {
  const plan = settings.billing === 'plan'
  switch (kind) {
    case 'authentication_failed':
    case 'oauth_org_not_allowed':
      return new UserError(plan ? 'This computer is not signed in to Claude.' : 'Claude rejected the API key.', {
        hint: plan ? 'Run `claude` in a terminal and sign in, or add an API key in Settings.' : 'Check the key in Settings.',
        status: 401,
      })
    case 'billing_error':
      return new UserError('Claude refused the request because of billing.', { hint: plan ? 'Check your Claude plan.' : 'The API account may be out of credits.', status: 401 })
    case 'rate_limit':
      return new UserError(plan ? 'Your Claude plan’s limit is used up for now.' : 'Claude’s rate limit was reached.', {
        hint: plan ? 'Wait for the limit to reset, or switch to an API key in Settings.' : 'Wait a minute and try again.',
        status: 429,
      })
    default:
      return new UserError('Claude is not answering right now.', { hint: `Reason given: ${kind}.`, status: 502 })
  }
}
