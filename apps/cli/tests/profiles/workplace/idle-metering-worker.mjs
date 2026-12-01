/** Keyless Session replay can read its usage without dispatching any worker job. */
export function apply(ctx) {
  const unexpected = async () => { throw new Error('Model accounting requested an execution resource') }
  ctx.provide('workplaceExecutionProvider', {
    identity: async () => 'idle-snapshot-worker', resources: async () => new Set(),
    create: unexpected, start: unexpected, observe: unexpected, release: unexpected,
  })
}
