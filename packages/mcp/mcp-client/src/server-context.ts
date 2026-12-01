/**
 * Publish connection-owned MCP resources and literal server instructions.
 *
 * @module @deepseek-ai/dsh-mcp-client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { McpResourceProvider } from '@deepseek-ai/dsh-mcp-resources'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { scopeOf } from '@deepseek-ai/dsh-scope'

/** Hide instructions from servers outside a scope's permitted set.
 * @param ctx Scoped policy owner.
 * @param servers Server identities whose instructions may reach this scope.
 * @returns Lifecycle-owned disposer restoring inherited presentation.
 */
export function restrictServerInstructions(ctx: Context, servers: readonly string[]): () => void {
  if (scopeOf(ctx) === undefined) throw new Error('MCP instruction restrictions require a scoped context')
  const allowed = new Set(servers.map(server => `mcp:${server}`))
  return ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    const result = await next()
    return { ...result, sections: result.sections.filter(section => !section.name.startsWith('mcp:') || allowed.has(section.name)) }
  })
}

/** Connection-owned values used by the resource and prompt consumers. */
export interface ServerContext {
  /** Resource access through the current connection generation. */
  resources: McpResourceProvider
  /**
   * Read the last successfully connected server's attributed instructions.
   * @returns literal prompt text, or an empty string when no server instructions are active.
   */
  instructions(): string
}

/**
 * Contribute server context to the services enabled by this composition.
 * @param ctx - server plugin's registration scope and effect owner.
 * @param server - configured server identity.
 * @param connection - live resource operations and successful instruction snapshot.
 */
export function registerServerContext(ctx: Context, server: string, connection: ServerContext): void {
  ctx.inject(['mcpResources'], (inner) => {
    inner.mcpResources.register(server, connection.resources)
  })
  ctx.inject(['systemPrompt'], (inner) => {
    inner.systemPrompt.section({
      name: `mcp:${server}`,
      order: inner.systemPrompt.getSectionOrder('MCP_SERVERS'),
      interpolate: false,
      text: () => connection.instructions(),
    })
  })
}
