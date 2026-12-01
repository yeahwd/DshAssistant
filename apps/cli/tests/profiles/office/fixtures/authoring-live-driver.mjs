/** Real-model Office tasks; independent file checks run outside model control. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { execa } from 'execa'

export const name = 'office-authoring-live-test'
export const inject = ['appReady', 'appExit', 'llm']

async function run(ctx, config) {
  const receipts = []
  const save = () => writeFile(config.result, JSON.stringify(receipts, null, 2) + '\n')
  const provider = config.provider ?? 'minimax-cn'
  const model = config.model ?? 'MiniMax-M3'
  const handle = await ctx.get('agents').create({
    sessionId: `s11-${config.scenario}`, meta: { cwd: config.workspace, agentPreset: 'office' },
    agentOptions: { provider, model },
    setup: agentCtx => ctx.get('agentPresets').mount(agentCtx, 'office').then(() => undefined),
  })
  ctx.get('permissionPresets').set(handle.agent.session, 'danger-full-access')
  async function turn(name, prompt) {
    const start = handle.agent.session.snapshotEvents().length
    handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
    await handle.agent.whenIdle()
    const events = handle.agent.session.snapshotEvents().slice(start)
    const end = events.at(-1)
    const receipt = { name, provider, model, end: end?.data?.reason?.kind,
      tools: events.filter(event => event.type === 'tool/call').map(event => event.data.name),
      failures: events.filter(event => event.type === 'turn/end' && event.data.reason.kind === 'error').map(event => event.data.reason.error.code) }
    receipts.push(receipt)
    await ctx.get('sessionPersistence').flush()
    await save()
    assert.equal(receipt.end, 'completed')
    return receipt
  }
  try {
    if (config.scenario !== 'documents') {
      await turn(config.scenario, config.prompt)
      return
    }
    const original = await turn('generate', '请读取 office-docx、office-xlsx、office-pptx 技能，使用它们的季度报告模板和当前目录 data.json 生成 report.docx、report.xlsx、report.pptx。先调用 load_workspace_dependencies 获取 Python。模板可复制到工作区内使用，请使用不同脚本文件名。保留 data.json 和 keep.txt，不安装依赖，不读取工作区之外的私人文件。暂时不重算、不渲染；后续我会独立验收。用 present 交付三个可编辑文件。')
    const result = await execa(config.python, [config.verifier, config.workspace, 'original'])
    original.verification = JSON.parse(result.stdout)
    const hashes = {}
    for (const extension of ['docx', 'xlsx', 'pptx']) hashes[extension] = createHash('sha256').update(await readFile(join(config.workspace, `report.${extension}`))).digest('hex')
    const edited = await turn('modify', '请基于刚生成的三个文件进行局部修改，另存为 report-edited.docx、report-edited.xlsx、report-edited.pptx，保持三个原文件字节不变。Word 和 PPT 只把标题“季度经营报告”改为“季度经营报告（复核版）”，保留表格、图表、第二页/第二张幻灯片、备注、字体、页眉页脚及其他内容。Excel 只把“季度数据”工作表的 B2 从 120 改为 135，保留公式、格式、图表和“保留说明”表。暂不重算、不渲染。重新打开验证后，用 present 交付三个新文件。')
    const modified = await execa(config.python, [config.verifier, config.workspace, 'edited'])
    edited.verification = JSON.parse(modified.stdout)
    for (const extension of ['docx', 'xlsx', 'pptx']) assert.equal(createHash('sha256').update(await readFile(join(config.workspace, `report.${extension}`))).digest('hex'), hashes[extension])
    assert.equal(await readFile(join(config.workspace, 'keep.txt'), 'utf8'), 'S11 keep unchanged.\n')
    edited.originalHashes = hashes
    edited.originalBytesPreserved = true
    await save()
  } finally { await handle.dispose() }
}

/** Attach after profile activation and settle through the application exit service. */
export function apply(ctx, config) {
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => {
    void run(ctx, config).then(() => exit(0), error => { console.error(error); exit(1) })
  }))
}
