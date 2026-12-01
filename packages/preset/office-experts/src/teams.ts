/** Independent, text-only reviews of material supplied by an office coordinator. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-team'
import type { SubagentActivation } from '@deepseek-ai/dsh-subagent'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'office-expert-teams'
export const inject = ['agentTeams', 'subagents', 'tools']

/** Scoped member permissions or the coordinator's maximum wait per review. */
export interface Config {
  /** Scope to install on this preset. */
  role: 'member' | 'coordinator'
  /** Coordinator deadline for the complete review, in milliseconds. */
  timeoutMs?: number
  /** Named assignments sharing the text-only member preset. */
  members?: { name: string; instruction: string }[]
}
export const Config: z<Config> = z.object({
  role: z.union(['member', 'coordinator']).required(),
  members: z.array(z.object({ name: z.string().required(), instruction: z.string().required() })),
  timeoutMs: z.number().step(1).min(1).max(2147483647),
})

interface Report {
  role: string
  taskId: string
  childId?: string
  outcome: 'completed' | 'failed' | 'cancelled' | 'timed-out'
  text: string
}

async function collect(
  ctx: Context, parent: Agent, role: string, instruction: string, brief: string, signal: AbortSignal,
): Promise<Report> {
  let task = await ctx.agentTeams.createTask(parent, { subject: role, description: instruction }, signal)
  let activation: SubagentActivation | undefined
  let closing: Promise<void> | undefined
  const stop = () => {
    if (activation && !closing) {
      closing = activation.dispose()
      // The owner awaits and reports teardown failures before returning the receipt.
      void closing.catch(() => undefined)
    }
  }
  let outcome: Report['outcome'] = 'failed'
  let text = ''
  try {
    activation = await ctx.subagents.startActivation({
      parent, agentPreset: 'office-team-member', provider: 'spawn', label: role, name: role + '-' + task.id,
      maxDepth: 1, delivery: 'caller', signal,
      prompt: [{ type: 'text', text: instruction + '\n\n' + brief }],
    })
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    task = await ctx.agentTeams.updateTask(parent, {
      taskId: task.id, expectedRevision: task.revision, action: 'reassign', owner: activation.childId,
    })
    const result = await activation.result
    text = result.output.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n').trim()
    outcome = result.stopReason === 'completed' && text ? 'completed' : result.stopReason === 'aborted' ? 'cancelled' : 'failed'
    if (outcome !== 'completed') text = result.diagnostic || result.stopReason
  } catch (error) {
    stop()
    text = error instanceof Error ? error.message : String(error)
  } finally {
    signal.removeEventListener('abort', stop)
    await closing
  }
  if (signal.aborted) outcome = signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError' ? 'timed-out' : 'cancelled'
  // The child Session owns its full report. The board retains the outcome and owner reference.
  const receipt = activation ? role + ' · ' + activation.childId : role
  task = await ctx.agentTeams.updateTask(parent, {
    taskId: task.id, expectedRevision: task.revision, action: 'edit', subject: role + ' · ' + outcome,
    description: instruction + '\n' + receipt,
  })
  if (task.status === 'in_progress') {
    await ctx.agentTeams.updateTask(parent, {
      taskId: task.id, expectedRevision: task.revision, action: outcome === 'completed' ? 'complete' : 'release',
    })
  }
  return { role, taskId: task.id, ...activation && { childId: activation.childId }, outcome, text }
}

/** Install the office coordinator or the durable text-only child preset.
 * @param ctx Agent-scoped plugin registrations.
 * @param config Selected role and coordinator deadline.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.role === 'member') {
    ctx.tools.restrict({ allow: [] })
    ctx.tools.guard(() => 'Office team members can only return text about the delegated brief.')
    return
  }
  const timeoutMs = config.timeoutMs
  if (timeoutMs === undefined) throw new Error('Office team coordinator requires timeoutMs')
  const members = config.members
  if (!members?.length || new Set(members.map(member => member.name)).size !== members.length) {
    throw new Error('Office teams require a nonempty roster with distinct member names.')
  }
  for (const { name, instruction } of members) {
    if (!/^[a-z][a-z0-9-]{0,9}$/u.test(name) || !instruction.trim() || instruction.length > 16000) {
      throw new Error('Office team members need a short lowercase name and an assignment of up to 16000 characters.')
    }
  }
  const lifetime = new AbortController()
  const active = new Set<Promise<unknown>>()
  const enabled = (agent?: Agent) => !!agent && !agent.session.header.parentSession && ctx.agentTeams.isEnabled(agent)
  ctx.tools.register(defineTool({
    name: 'office_expert_team',
    description: 'Collect independent reviews of the supplied brief from the configured expert team. Summarize each distinct finding once and identify unfinished reviews.',
    parameters: { brief: { type: 'string', required: true, description: 'Self-contained material and question for all text-only team members.' } },
    output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
    async execute({ brief }, exec) {
      const parent = exec.agent
      if (!parent || !enabled(parent)) throw new Error('Enable agent teamwork on the office root Session first.')
      if (!brief.trim()) throw new Error('Provide a nonempty review brief.')
      const signal = AbortSignal.any([exec.signal, lifetime.signal, AbortSignal.timeout(timeoutMs)])
      const pending = Promise.all(members.map(async ({ name: role, instruction }) => {
        try { return await collect(ctx, parent, role, instruction, brief, signal) }
        catch (error) {
          return { role, outcome: 'unrecorded' as const, detail: error instanceof Error ? error.message : String(error) }
        }
      }))
      active.add(pending)
      try {
        const results = await pending
        const findings = new Map<string, string[]>()
        const receipts = results.map((result) => {
          if (result.outcome === 'unrecorded') return result
          const { text, ...member } = result
          if (member.outcome !== 'completed') return { ...member, detail: text }
          const roles = findings.get(text) ?? []
          roles.push(member.role)
          findings.set(text, roles)
          return member
        })
        return JSON.stringify({ members: receipts, findings: [...findings].map(([text, roles]) => ({ text, roles })) })
      } finally { active.delete(pending) }
    },
  }), { when: ({ agent }) => enabled(agent) })
  ctx.effect(() => async () => { lifetime.abort(); await Promise.allSettled(active) }, 'office expert reviews')
}
