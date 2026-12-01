/** Observe active test bundles and exercise the installed product's enable switch. */
export const inject = ['appReady', 'appExit', 'pluginManager']
export function apply(ctx) {
  ctx.effect(() =>
    ctx.appReady.onReady(async () => {
      try {
        const toggle = process.env.DSH_TEST_CATALOG_TOGGLE
        if (toggle) {
          const result = await ctx.pluginManager.setBundleEnabled('@workplace/skill', toggle === 'on')
          if (result.error) throw new Error(JSON.stringify(result))
        }
        const active = {}
        for (const type of ['expert', 'skill', 'template', 'connector']) {
          const value = ctx.get('catalogFixture' + type)
          if (value !== undefined) active[type] = value
        }
        process.send({ active })
        ctx.appExit(0)
      } catch (error) {
        process.send({ error: String(error) })
        ctx.appExit(1)
      }
    }),
  )
}
