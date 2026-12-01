/** Agent reads and review proposals share the resource checks used by human editors. */
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { AccessError } from '@deepseek-ai/dsh-workplace-identity'
import { operation, type TeamLibrary } from './library.ts'
/** Bind tools to workplace-authenticated Agent Sessions.
 * @param ctx Owner of registrations and workplace identities.
 * @param library Shared document authority.
 */
export function teamTools(ctx: Context, library: TeamLibrary): void {
  const directory = ctx.workplace.directory
  const output = {
    schema: {
      type: 'object' as const,
      additionalProperties: false as const,
      properties: { text: { type: 'string' as const, required: true as const } },
    },
    render: (_args: object, v: { text: string }) => [{ type: 'text' as const, text: v.text }],
  }
  ctx.effect(
    () =>
      ctx.tools.register(
        defineTool({
          name: 'read_shared_document',
          description:
            'List accessible team documents, or read one accepted text and its revision by owner and object ID.',
          parameters: { owner: { type: 'string' }, id: { type: 'string' } },
          output,
          execute: (args, exec) => {
            if (!exec.agent) throw new AccessError(403)
            const a = directory.agentMember(exec.agent.session.id)
            if (!args.owner && !args.id) return Promise.resolve({ text: JSON.stringify(library.list(a).items) })
            const d = library.read(a, args.owner ?? '', args.id ?? '')
            const latest = d.versions.at(-1)
            if (!latest) throw new Error('Missing accepted document version')
            return Promise.resolve({
              text: JSON.stringify({
                name: d.name,
                role: d.role,
                base: d.versions.length - 1,
                text: latest.text,
              }),
            })
          },
          presentCall: args => ({ card: 'generic', title: 'Read shared document', kind: 'other', rawInput: args }),
        }),
        { when: ({ agent }) => directory.hasAgent(agent.session.id) },
      ),
    'shared document reader',
  )
  ctx.effect(
    () =>
      ctx.tools.register(
        defineTool({
          name: 'suggest_shared_document',
          description:
            'Propose a complete text revision for an editable team document. The owner reviews it before publication. Reuse the operation UUID when retrying.',
          parameters: {
            owner: { type: 'string', required: true },
            id: { type: 'string', required: true },
            op: { type: 'string', required: true },
            base: { type: 'integer', required: true },
            text: { type: 'string', required: true },
          },
          output,
          execute: async (args, exec) => {
            const agent = exec.agent
            if (!agent) throw new AccessError(403)
            await library.edit(
              () => directory.agentMember(agent.session.id),
              operation.parse({ ...args, kind: 'suggest' }),
            )
            return { text: JSON.stringify({ id: args.op, state: 'pending' }) }
          },
          presentCall: args => ({
            card: 'generic',
            title: 'Suggest document changes',
            kind: 'other',
            rawInput: { owner: args.owner, id: args.id, base: args.base },
          }),
        }),
        { when: ({ agent }) => directory.hasAgent(agent.session.id) },
      ),
    'shared document proposals',
  )
}
