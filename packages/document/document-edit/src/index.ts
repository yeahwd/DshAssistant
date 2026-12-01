/** Host-owned version checks, file writes and replayable Markdown reviews. */
import { randomUUID } from 'node:crypto'
import { basename, dirname, extname, join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { FsError } from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import { markdown, manualChange, applyChange } from './markdown.ts'
import { historySchema, replay, type EditHistory, type EditRecord, type WriteAction } from './history.ts'
import { replayWord, wordReviewsSchema, type WordRecord, type WordReviews } from './word-history.ts'
import { parseSlidePatches, parseSlideSelection } from './presentation.ts'
import { parseReplacement, parseSelection } from './workbook.ts'
import { rewrite } from './model.ts'
import type { DocumentEditProvider, EditProposal, EditSnapshot, ProposalId, TextChange, WordBookmarkId, WordCopyId, WordLaunch, WordProvider, WordSource } from './types.ts'

export type * from './types.ts'
export type { DocumentEditModelRequest } from './model.ts'
export type { WordRecord } from './word-history.ts'
export type { EditRecord } from './history.ts'
declare module '@deepseek-ai/cordis' { interface Context { documentEdit: DocumentEdit } }

/** Bounds on complete editable files and auxiliary model requests. */
export interface Config {
  /** Maximum bytes in one complete source or edited file. */
  maxFileBytes: number
  /** Maximum UTF-8 bytes in the rewrite instruction. */
  maxInstructionBytes: number
  /** Maximum model output tokens per suggestion. */
  maxOutputTokens: number
  /** Deadline in milliseconds for a rewrite request. */
  timeoutMs: number
}
const positive = () => z.number().step(1).min(1).required()
function fail(code: 'conflict' | 'forbidden' | 'history-unavailable' | 'invalid-selection' | 'invalid-text' | 'read-only' | 'review-changed' | 'too-large' | 'unavailable' | 'unsupported' | 'unsupported-workbook' | 'unsupported-presentation' | 'written-history-uncertain'): never { throw new RemoteError(`document-edit/${code}`, 'Document editing: ' + code, {}) }
type Source = Awaited<ReturnType<DocumentEdit['readSource']>>

/** Optional Markdown editing service for owner-accessible workspace files. */
export default class DocumentEdit extends TypertRemoteService {
  static inject = ['fs', 'sandboxPolicy', 'sessions', 'sessionProjections', 'llm', 'agentDefaultModel']
  static Config: z<Config> = z.object({
    maxFileBytes: positive(), maxInstructionBytes: positive(), maxOutputTokens: positive(), timeoutMs: positive(),
  })
  private readonly formats = new Map<string, DocumentEditProvider>()
  private readonly pending = new Map<string, Promise<void>>()
  private readonly lifetime = new AbortController()
  private wordReviews!: ProjectionHandle<WordReviews>
  private history!: ProjectionHandle<EditHistory>

  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'documentEdit')
    ctx.effect(() => this.register(markdown))
  }
  protected async [Service.init](): Promise<void> {
    this.history = await this.ctx.sessionProjections.register({
      key: 'documentEdit', stateVersion: 1, stateSchema: historySchema, init: () => ({}),
      apply: (state, event) => event.type === 'document-edit/change' ? replay(state, event.data) : state,
    })
    this.wordReviews = await this.ctx.sessionProjections.register({
      key: 'documentEdit.word', stateVersion: 1, stateSchema: wordReviewsSchema, init: () => ({}),
      apply: (state, event) => (event.type === 'document-edit/word' || event.type === 'document-edit/workbook' || event.type === 'document-edit/presentation') ? replayWord(state, event.data) : state,
    })
    this.ctx.effect(() => async () => { this.lifetime.abort(); await Promise.all(this.pending.values()) })
  }

  /**
   * Register one file format.
   * @param provider Suffixes and lossless selection mapper.
   * @returns Lifetime disposer.
   */
  register(provider: DocumentEditProvider): () => void {
    if (provider.extensions.some(ext => this.formats.has(ext))) throw new Error('Document format already registered')
    for (const ext of provider.extensions) this.formats.set(ext, provider)
    return () => { for (const ext of provider.extensions) if (this.formats.get(ext) === provider) this.formats.delete(ext) }
  }

  private word: WordProvider | undefined

  /**
   * Install a private Word editor for the lifetime of its delivery routes.
   * @param provider Owner of signed editor configurations.
   * @returns Registration disposer.
   */
  registerWord(provider: WordProvider): () => void {
    if (this.word) throw new Error('Word editor already registered')
    this.word = provider
    return () => { if (this.word === provider) this.word = undefined }
  }

  private wordProvider(): WordProvider {
    if (principalOf(this.ctx.invocation) !== undefined) fail('forbidden')
    if (!this.word) fail('unavailable')
    return this.word
  }

  /**
   * Open a DOCX working copy in the configured private editor.
   * @param agent Owner Session.
   * @param path Workspace file.
   * @param signal Cancellation.
   * @returns Signed editor configuration.
   */
  @Remote
  async openWord(agent: Agent, path: string, signal: AbortSignal): Promise<WordLaunch> {
    return this.openOffice(agent, path, 'docx', signal)
  }

  /**
   * Open a supported workbook as a private working copy.
   * @param agent Owner Session.
   * @param path XLSX file in the workspace.
   * @param signal Cancellation.
   * @returns Signed editor configuration.
   */
  @Remote
  async openWorkbook(agent: Agent, path: string, signal: AbortSignal): Promise<WordLaunch> {
    return this.openOffice(agent, path, 'xlsx', signal)
  }

  /**
   * Open an editable presentation or an isolated preview that cannot publish.
   * @param agent Owner Session.
   * @param path Workspace presentation.
   * @param previewOnly Whether saves must be discarded.
   * @param signal Client cancellation.
   * @returns Signed editor configuration.
   */
  @Remote
  async openPresentation(agent: Agent, path: string, previewOnly: boolean, signal: AbortSignal): Promise<WordLaunch> {
    return this.openOffice(agent, path, 'pptx', signal, previewOnly)
  }

  private async openOffice(agent: Agent, path: string, fileType: 'docx' | 'xlsx' | 'pptx', signal: AbortSignal, previewOnly = false): Promise<WordLaunch> {
    const word = this.wordProvider()
    if (fileType === 'pptx' && (!word.latestSlideExport || !word.maxSlideElements)) fail('unavailable')
    if (fileType === 'xlsx' && (!word.latestWorkbookExport || !word.maxRangeCells)) fail('unavailable')
    if (extname(path).toLowerCase() !== '.' + fileType) fail('unsupported')
    const resolve = async (signal: AbortSignal) => {
      signal.throwIfAborted()
      const fs = agent.ctx.get('fs')
      const policy = agent.ctx.get('sandboxPolicy')?.resolve({ session: agent.session })
      if (!fs || !policy) fail('unavailable')
      if (policy.mode === 'read-only') fail('read-only')
      const opts = { cwd: policy.workspaceRoot, signal }
      const root = await fs.resolve(policy.workspaceRoot, opts)
      const target = await fs.resolve(path, opts)
      if (!fs.contains(root, target) || (await fs.lstat(path, opts, signal))?.type !== 'file') fail('unavailable')
      const stat = await fs.stat(target, signal)
      if (stat?.type !== 'file') fail('unavailable')
      if ((stat.size ?? 0) > word.maxFileBytes) fail('too-large')
      return { fs, target, policy, opts, root, version: stat.version }
    }
    const base = await resolve(signal)
    const current = async (signal: AbortSignal) => {
      const found = await resolve(signal)
      if (found.version !== base.version || found.target.targetKey !== base.target.targetKey || found.root.targetKey !== base.root.targetKey) fail('conflict')
      return found
    }
    const copyPath = (digest: string) => {
      if (!/^[a-f0-9]{64}$/.test(digest)) fail('forbidden')
      const file = base.target.displayPath
      return join(dirname(file), basename(file, extname(file)) + '.' + digest + '.' + fileType)
    }
    const source: WordSource = {
      fileType, previewOnly, path: base.target.targetKey, title: basename(path), version: base.version, owner: agent.id,
      check: async (signal) => { await current(signal) },
      read: async (signal) => {
        const { fs, target } = await current(signal)
        const bytes = await fs.readBytes(target, signal, word.maxFileBytes)
        await current(signal)
        return bytes
      },
      readCopy: async (digest, signal) => {
        const { fs, opts, root } = await current(signal)
        const file = copyPath(digest)
        const target = await fs.resolve(file, opts)
        if (!fs.contains(root, target) || (await fs.lstat(file, opts, signal))?.type !== 'file') fail('forbidden')
        return fs.readBytes(target, signal, word.maxFileBytes)
      },
      publish: async (bytes, suffix, signal) => {
        if (previewOnly) fail('forbidden')
        if (!/^[a-f0-9]{64}$/.test(suffix) || bytes.length > word.maxFileBytes) fail('invalid-text')
        const { fs, policy, opts, root, target } = await current(signal)
        const destination = await fs.resolve(copyPath(suffix), opts)
        if (!fs.contains(root, destination) || destination.targetKey === target.targetKey) fail('forbidden')
        const receipt = { path: target.targetKey, version: base.version, destination: destination.targetKey, sha256: suffix }
        await this.recordWord(agent, { kind: 'export-intent', ...receipt }, fileType)
        await current(signal)
        try {
          await fs.createBytes(destination, bytes, signal, policy)
        } catch (error) {
          if (!(error instanceof FsError) || (error.code !== 'FS_STALE_VERSION' && error.code !== 'FS_NOT_OBSERVED')) throw error
          const entry = await fs.lstat(destination.displayPath, opts, signal)
          if (entry?.type !== 'file') fail('conflict')
          const existing = await fs.readBytes(destination, signal, word.maxFileBytes)
          if (!Buffer.from(bytes).equals(existing)) fail('conflict')
        }
        await this.recordWord(agent, { kind: 'exported', ...receipt }, fileType)
      },
    }
    try { return await word.open(source, signal) } catch (error) {
      if (error instanceof Error && error.name === 'UnsupportedPresentationError') fail('unsupported-presentation')
      if (error instanceof Error && error.name === 'UnsupportedWorkbookError') fail('unsupported-workbook')
      throw error
    }
  }

  /**
   * Check the opened source before editing or exporting its working copy.
   * @param agent Owner Session.
   * @param key Working copy identifier.
   * @param signal Cancellation.
   * @returns Current source version.
   */
  @Remote
  async checkWord(agent: Agent, key: WordCopyId, signal: AbortSignal): Promise<string> {
    return (await this.wordProvider().check(agent.id, key, signal)).version
  }

  /**
   * Release an unused launch grant. An editor that fetched its source can still finish saving.
   * @param agent Owner Session.
   * @param key Working copy identifier.
   */
  @Remote
  async abandonWord(agent: Agent, key: WordCopyId): Promise<void> {
    await this.wordProvider().abandon(agent.id, key)
  }

  /**
   * Request a plain-text replacement for a bookmarked passage.
   * @param agent Owner Session.
   * @param key Working copy identifier.
   * @param bookmark Editor bookmark for the selected passage.
   * @param before Selected text.
   * @param start First selected position.
   * @param end Exclusive end.
   * @param instruction Requested rewrite.
   * @param signal Cancellation.
   * @returns Replacement for review.
   */
  @Remote
  async suggestWord(
    agent: Agent, key: WordCopyId, bookmark: WordBookmarkId, before: string,
    start: number, end: number, instruction: string, signal: AbortSignal,
  ): Promise<string> {
    signal = AbortSignal.any([signal, this.lifetime.signal])
    const provider = this.wordProvider()
    const source = await provider.check(agent.id, key, signal)
    if (source.fileType && source.fileType !== 'docx') fail('unsupported')
    if (!/^DSH[a-f0-9]{32}$/.test(bookmark) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start ||
      !before.trim() || /[\r\n\t]/.test(before) || Buffer.byteLength(before) > this.config.maxFileBytes ||
      !instruction.trim() || Buffer.byteLength(instruction) > this.config.maxInstructionBytes) fail('invalid-selection')
    const after = await rewrite(agent, { before, instruction, start, end, version: JSON.stringify([source.path, source.version, key, bookmark]) }, this.config, signal, 'word')
    if (/[\r\n\t]/.test(after) || Buffer.byteLength(after) > this.config.maxFileBytes) fail('invalid-text')
    await provider.check(agent.id, key, signal)
    await this.recordWord(agent, { kind: 'proposed', path: source.path, version: source.version, key, bookmark, before, after })
    return after
  }

  /**
   * Generate a rectangular replacement for a selected workbook range.
   * @param agent Owner Session.
   * @param key Opened workbook.
   * @param bookmark Hidden defined name tracking the selected cells.
   * @param before JSON selection with the sheet, address, values, formulas and formats.
   * @param instruction User instruction.
   * @param signal Cancellation.
   * @returns Canonical typed cell matrix for review.
   */
  @Remote
  async suggestWorkbook(agent: Agent, key: WordCopyId, bookmark: WordBookmarkId, before: string,
    instruction: string, signal: AbortSignal): Promise<string> {
    const provider = this.wordProvider()
    const source = await provider.check(agent.id, key, signal)
    if (source.fileType !== 'xlsx') fail('unsupported')
    if (!/^DSHR[a-f0-9]{32}$/.test(bookmark) || !instruction.trim() || Buffer.byteLength(instruction) > this.config.maxInstructionBytes ||
      Buffer.byteLength(before) > this.config.maxFileBytes) fail('invalid-selection')
    if (!provider.maxRangeCells) fail('unavailable')
    let selection
    try { selection = parseSelection(before, provider.maxRangeCells) }
    catch { fail('invalid-selection') }
    const request = { before, instruction, start: 0, end: selection.cells.flat().length,
      version: JSON.stringify([source.path, source.version, key, bookmark]) }
    const result = await rewrite(agent, request, this.config, AbortSignal.any([signal, this.lifetime.signal]), 'workbook')
    if (Buffer.byteLength(result) > this.config.maxFileBytes) fail('too-large')
    let after
    try { after = parseReplacement(result, selection) }
    catch { fail('invalid-text') }
    await provider.check(agent.id, key, signal)
    await this.recordWord(agent, { kind: 'proposed', path: source.path, version: source.version, key, bookmark, before, after }, 'xlsx')
    return after
  }

  /**
   * Locate the latest XLSX copy confirmed by a signed save notification.
   * @param agent Owner Session.
   * @param key Workbook grant.
   * @param signal Cancellation.
   * @returns Verified download address or null while awaiting a save.
   */
  @Remote
  async workbookExport(agent: Agent, key: WordCopyId, signal: AbortSignal): Promise<string | null> {
    const provider = this.wordProvider()
    const source = await provider.check(agent.id, key, signal)
    if (!provider.latestWorkbookExport || source.fileType !== 'xlsx') fail('unsupported')
    return provider.latestWorkbookExport(key)
  }

  /**
   * Prepare typed changes for the selected slide drawings.
   * @param agent Owner Session.
   * @param key Presentation working copy.
   * @param bookmark Review identifier.
   * @param before Selected properties in JSON.
   * @param instruction Requested changes.
   * @param signal Cancellation.
   * @returns Reviewed set of changes in JSON.
   */
  @Remote
  async suggestSlide(agent: Agent, key: WordCopyId, bookmark: WordBookmarkId, before: string,
    instruction: string, signal: AbortSignal): Promise<string> {
    const provider = this.wordProvider()
    const source = await provider.check(agent.id, key, signal)
    if (source.fileType !== 'pptx' || source.previewOnly || !provider.maxSlideElements) fail('unsupported')
    if (!/^DSHP[a-f0-9]{32}$/.test(bookmark) || !instruction.trim() || Buffer.byteLength(instruction) > this.config.maxInstructionBytes ||
      Buffer.byteLength(before) > this.config.maxFileBytes) fail('invalid-selection')
    let selected
    try { selected = parseSlideSelection(before, provider.maxSlideElements) } catch { fail('invalid-selection') }
    const request = { before, instruction, start: 0, end: selected.items.length,
      version: JSON.stringify([source.path, source.version, key, bookmark]) }
    const result = await rewrite(agent, request, this.config, AbortSignal.any([signal, this.lifetime.signal]), 'presentation')
    if (Buffer.byteLength(result) > this.config.maxFileBytes) fail('too-large')
    let after
    try { after = parseSlidePatches(result, selected) } catch { fail('invalid-text') }
    await provider.check(agent.id, key, signal)
    await this.recordWord(agent, { kind: 'proposed', path: source.path, version: source.version, key, bookmark, before, after }, 'pptx')
    return after
  }

  /**
   * Locate a confirmed PPTX save for this owner and source revision.
   * @param agent Owner Session.
   * @param key Primary editor grant.
   * @param signal Cancellation.
   * @returns Verified download address, or null before a successful save.
   */
  @Remote
  async slideExport(agent: Agent, key: WordCopyId, signal: AbortSignal): Promise<string | null> {
    const provider = this.wordProvider()
    const source = await provider.check(agent.id, key, signal)
    if (source.fileType !== 'pptx' || source.previewOnly || !provider.latestSlideExport) fail('unsupported')
    return provider.latestSlideExport(key)
  }

  private async recordWord(agent: Agent, entry: WordRecord, format: 'docx' | 'xlsx' | 'pptx' = 'docx'): Promise<void> {
    agent.session.append(format === 'pptx' ? 'document-edit/presentation' : format === 'xlsx' ? 'document-edit/workbook' : 'document-edit/word', entry)
    if (!await this.ctx.sessions.flush(agent.session)) fail('history-unavailable')
  }

  /**
   * Record the review decision against the current source and matching working copy.
   * @param agent Owner Session.
   * @param key Working copy identifier.
   * @param bookmark Reviewed selection.
   * @param accept Whether the user authorizes the proposed replacement.
   * @param signal Cancellation.
   * @returns The authorized replacement, or null after rejection.
   */
  @Remote
  async decideWord(agent: Agent, key: WordCopyId, bookmark: WordBookmarkId, accept: boolean, signal: AbortSignal): Promise<string | null> {
    const provider = this.wordProvider()
    const source = await provider.check(agent.id, key, signal)
    return this.exclusive(source.path, async () => {
      await provider.check(agent.id, key, signal)
      const pending = this.wordReviews.stateOf(agent.session)[source.path]
      if (!pending || pending.key !== key || pending.bookmark !== bookmark || pending.version !== source.version) fail('review-changed')
      await this.recordWord(agent, { kind: 'decision', path: source.path, version: source.version, key, bookmark, accept }, source.fileType)
      return accept ? pending.after : null
    })
  }

  private async readSource(agent: Agent, path: string, signal: AbortSignal) {
    signal.throwIfAborted()
    if (principalOf(this.ctx.invocation) !== undefined) fail('forbidden')
    const fs = agent.ctx.get('fs')
    if (!fs) fail('unavailable')
    const policy = agent.ctx.get('sandboxPolicy')?.resolve({ session: agent.session })
    if (!policy) fail('unavailable')
    const opts = { cwd: policy.workspaceRoot, signal }
    const [root, target, entry] = await Promise.all([
      fs.resolve(policy.workspaceRoot, { signal }), fs.resolve(path, opts), fs.lstat(path, opts, signal),
    ])
    if (!fs.contains(root, target) || entry?.type !== 'file') fail('unavailable')
    const provider = this.formats.get(extname(target.displayPath).slice(1).toLowerCase())
    if (!provider) fail('unsupported')
    const stat = await fs.stat(target, signal)
    if (stat?.type !== 'file') fail('unavailable')
    if ((stat.size ?? 0) > this.config.maxFileBytes) fail('too-large')
    const bytes = await fs.readBytes(target, signal, this.config.maxFileBytes)
    if (bytes.includes(0)) fail('invalid-text')
    let raw: string
    try { raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) }
    catch (cause) { throw new RemoteError('document-edit/invalid-text', 'Expected UTF-8 Markdown', {}, { cause }) }
    const latest = await fs.resolve(path, opts)
    if (latest.targetKey !== target.targetKey || (await fs.stat(latest, signal))?.version !== stat.version) fail('conflict')
    return { fs, policy, target, version: stat.version, raw, provider }
  }
  private snapshot(agent: Agent, source: Source): EditSnapshot {
    const state = this.history.stateOf(agent.session)[source.target.targetKey]
    const available = state?.version === source.version && !!state.change
    return { text: source.provider.display(source.raw), version: source.version, proposal: state?.proposal ?? null,
      canUndo: available && !state.undone, canRedo: available && state.undone }
  }
  private async record(agent: Agent, entry: EditRecord): Promise<void> {
    agent.session.append('document-edit/change', entry)
    if (!await this.ctx.sessions.flush(agent.session)) fail('history-unavailable')
  }
  private async exclusive<T>(key: string, run: () => Promise<T>): Promise<T> {
    const task = (this.pending.get(key) ?? Promise.resolve()).then(run)
    const finished = task.then(() => {}, () => {})
    this.pending.set(key, finished)
    try { return await task } finally { if (this.pending.get(key) === finished) this.pending.delete(key) }
  }

  /**
   * Read the current file and recover applicable editing actions.
   * @param agent Addressed Session.
   * @param path Markdown file.
   * @param signal Cancellation.
   * @returns Current file and applicable actions.
   */
  @Remote
  async open(agent: Agent, path: string, signal: AbortSignal): Promise<EditSnapshot> {
    signal = AbortSignal.any([signal, this.lifetime.signal])
    return this.snapshot(agent, await this.readSource(agent, path, signal))
  }

  /**
   * Generate a replacement for an exact selection.
   * @param agent Addressed Session.
   * @param path File.
   * @param version Displayed revision.
   * @param start Selection start.
   * @param end Selection end.
   * @param instruction Requested rewrite.
   * @param signal Cancellation.
   * @returns Reviewable replacement without saving the file.
   */
  @Remote
  async suggest(
    agent: Agent,
    path: string,
    version: string,
    start: number,
    end: number,
    instruction: string,
    signal: AbortSignal,
  ): Promise<EditSnapshot> {
    signal = AbortSignal.any([signal, this.lifetime.signal])
    const source = await this.readSource(agent, path, signal)
    if (source.version !== version) fail('conflict')
    if (start >= end || !instruction.trim() || Buffer.byteLength(instruction) > this.config.maxInstructionBytes) fail('invalid-selection')
    source.provider.replace(source.raw, start, end, '')
    const before = source.provider.display(source.raw).slice(start, end)
    const after = await rewrite(agent, { before, instruction, start, end, version }, this.config, signal)
    if (Buffer.byteLength(after) > this.config.maxFileBytes) fail('too-large')
    source.provider.replace(source.raw, start, end, after)
    return this.exclusive(source.target.targetKey, async () => {
      const current = await this.readSource(agent, path, signal)
      if (current.target.targetKey !== source.target.targetKey || current.version !== version) fail('conflict')
      const proposal: EditProposal = { id: randomUUID() as ProposalId, version, start, end, before, after }
      await this.record(agent, { kind: 'propose', path: current.target.targetKey, proposal })
      return this.snapshot(agent, current)
    })
  }

  /**
   * Commit a manual draft against the displayed revision.
   * @param agent Editing Session.
   * @param path Markdown file.
   * @param version Base version.
   * @param draft Complete edited text.
   * @param signal Cancellation.
   * @returns Saved revision.
   */
  @Remote
  async save(agent: Agent, path: string, version: string, draft: string, signal: AbortSignal): Promise<EditSnapshot> {
    signal = AbortSignal.any([signal, this.lifetime.signal])
    if (Buffer.byteLength(draft) > this.config.maxFileBytes) fail('too-large')
    return this.modify(agent, path, signal, source => this.write(agent, source, version, 'manual', manualChange(source.provider, source.raw, draft), null, signal))
  }

  /**
   * Accept or reject the displayed proposal.
   * @param agent Reviewing Session.
   * @param path File.
   * @param id Displayed proposal.
   * @param accept Apply or discard it.
   * @param signal Cancellation.
   * @returns Latest file and history.
   */
  @Remote
  async decide(agent: Agent, path: string, id: ProposalId, accept: boolean, signal: AbortSignal): Promise<EditSnapshot> {
    signal = AbortSignal.any([signal, this.lifetime.signal])
    return this.modify(agent, path, signal, async (source) => {
      const proposal = this.snapshot(agent, source).proposal
      if (!proposal || proposal.id !== id) fail('review-changed')
      if (!accept) {
        await this.record(agent, { kind: 'reject', path: source.target.targetKey, id })
        return this.snapshot(agent, source)
      }
      if (proposal.version !== source.version) fail('conflict')
      return this.write(agent, source, proposal.version, 'accept', source.provider.replace(source.raw, proposal.start, proposal.end, proposal.after), id, signal)
    })
  }

  /**
   * Undo or redo the last saved change.
   * @param agent Editing Session.
   * @param path File.
   * @param version Displayed revision.
   * @param redo Reapply the last undone change.
   * @param signal Cancellation.
   * @returns Saved revision.
   */
  @Remote
  async restore(agent: Agent, path: string, version: string, redo: boolean, signal: AbortSignal): Promise<EditSnapshot> {
    signal = AbortSignal.any([signal, this.lifetime.signal])
    return this.modify(agent, path, signal, (source) => {
      const state = this.history.stateOf(agent.session)[source.target.targetKey]
      if (!state?.change || state.version !== version || source.version !== version || state.undone !== redo) fail('conflict')
      const { offset, before, after } = state.change
      return this.write(agent, source, version, redo ? 'redo' : 'undo', redo ? state.change : { offset, before: after, after: before }, null, signal)
    })
  }
  private async modify(
    agent: Agent,
    path: string,
    signal: AbortSignal,
    run: (source: Source) => Promise<EditSnapshot>,
  ): Promise<EditSnapshot> {
    const source = await this.readSource(agent, path, signal)
    return this.exclusive(source.target.targetKey, async () => {
      const current = await this.readSource(agent, path, signal)
      if (source.target.targetKey !== current.target.targetKey) fail('conflict')
      return run(current)
    })
  }
  private async write(
    agent: Agent,
    source: Source,
    base: string,
    action: WriteAction,
    change: TextChange,
    proposalId: ProposalId | null,
    signal: AbortSignal,
  ): Promise<EditSnapshot> {
    if (source.version !== base) fail('conflict')
    if (source.policy.mode === 'read-only') fail('read-only')
    const raw = applyChange(source.raw, change)
    if (action === 'manual' && raw === source.raw) return this.snapshot(agent, source)
    if (Buffer.byteLength(raw) > this.config.maxFileBytes) fail('too-large')
    const operation = { path: source.target.targetKey, base, change, action, proposalId }
    await this.record(agent, { ...operation, kind: 'intent' })
    let version
    try {
      const policy = agent.ctx.get('sandboxPolicy')?.resolve({ session: agent.session })
      if (!policy) fail('unavailable')
      if (policy.mode === 'read-only') fail('read-only')
      version = (await source.fs.writeText(source.target, raw, { kind: 'replaceIfVersion', version: source.version }, signal, policy)).version
    } catch (error) {
      if (error instanceof FsError && error.code === 'FS_STALE_VERSION') fail('conflict')
      throw error
    }
    try { await this.record(agent, { ...operation, kind: 'written', version }) }
    catch (cause) { throw new RemoteError('document-edit/written-history-uncertain', 'File written. Reload to verify its history.', {}, { cause }) }
    return this.snapshot(agent, { ...source, raw, version })
  }
}

export { markdown, applyChange } from './markdown.ts'
