/** Original-file menu contributions owned by the file-action capability. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type {} from '@deepseek-ai/dsh-api-session-controller/remote'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { FileActions, FileActionSource } from '../types.ts'
import { fileMediaUrl } from '@deepseek-ai/dsh-util-workspace-path'
import mime from 'mime'
import type { FileActionKey } from './locales.ts'

/** A selected source version is unavailable; no save has started. */
class FileChangedError extends Error {}

/**
 * Register original-byte operations without requiring an application-opening plugin.
 * @param ctx - menu and authorized file-read services.
 * @param actions - file-action owner.
 * @param t - localized labels and feedback.
 */
export function registerFileMenus(ctx: Context, actions: FileActions, t: (key: FileActionKey) => string): void {
  const lifetime = new AbortController()
  ctx.effect(() => () => { lifetime.abort() }, 'file actions: feedback lifetime')
  const read = (sessionId: SessionId, path: string, mediaType: string, error: string, expectedVersion?: string) => async (
    signal: AbortSignal,
  ): Promise<Blob> => {
    const options = expectedVersion === undefined ? {} : { expectedVersion }
    const result = await ctx.remote.workspaceFiles.readBytes(sessionId, path, options, signal)
    if (!result.ok) {
      if (result.error.code === 'workspace-file/changed') throw new FileChangedError()
      throw new Error(error)
    }
    return new Blob([new Uint8Array(result.value.data)], { type: mediaType })
  }
  const attempt = async (operation: () => Promise<void>): Promise<void> => {
    try { await operation() } catch (error) {
      if (!(error instanceof FileChangedError)) throw error
      if (!lifetime.signal.aborted) ctx.contextMenus.notify(t('menu.fileChanged'), false)
    }
  }
  const save = (source: FileActionSource, mode: 'download' | 'saveAs'): Promise<void> => attempt(async () => {
    const result = await actions.save(source, mode)
    lifetime.signal.throwIfAborted()
    if (result.status === 'cancelled') return
    ctx.contextMenus.notify(
      t(result.status === 'requested' ? 'menu.downloadStarted' : mode === 'download' ? 'menu.downloaded' : 'menu.saved'),
      true,
      result.status !== 'saved' ? undefined : {
        label: t(document.documentElement.dataset.platform === 'darwin' ? 'menu.finder' : 'menu.reveal'),
        failureLabel: t('path.revealError'),
        run: async () => {
          lifetime.signal.throwIfAborted()
          const opened = await ctx.remote.session.openWorkspacePath({ path: result.path, action: 'reveal' }, lifetime.signal)
          if (!opened.ok) throw new Error('File location unavailable')
        },
      },
    )
  })
  const copy = (source: FileActionSource): Promise<void> => attempt(async () => {
    await actions.copyImage(source)
    ctx.contextMenus.notify(t('menu.copied'), true)
  })
  ctx.effect(() => ctx.contextMenus.register({
    id: 'file-actions.file', target: 'file', order: 200,
    resolve: async ({ sessionId, path, version }, signal) => {
      let absolutePath: string | undefined
      let selectedVersion = version
      try {
        const result = await ctx.remote.workspaceFiles.stat(sessionId, path, signal)
        absolutePath = result.ok ? result.value.absolutePath : undefined
        if (selectedVersion === undefined && result.ok) selectedVersion = result.value.version
      } catch (_error) {
        // Failed metadata disables operations that require the source file.
        signal.throwIfAborted()
      }
      signal.throwIfAborted()
      const available = absolutePath !== undefined
      const mediaType = mime.getType(path) ?? ''
      const source: FileActionSource = {
        url: fileMediaUrl(document.baseURI, absolutePath ?? path) ?? path,
        name: path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1),
        mediaType,
        read: read(sessionId, path, mediaType, 'Original file unavailable', selectedVersion),
      }
      return [
        ...mediaType.startsWith('image/') ? [
          { id: 'copyImage', icon: { key: 'file-actions.copy' }, separatorBefore: true, failureLabel: t('menu.copyFailed'),
            label: t('menu.copyImage'), disabled: !available, run: () => copy(source) },
        ] : [],
        ...mediaType.startsWith('image/') || !actions.canSaveAs ? [
          { id: 'download', icon: { key: 'file-actions.download' }, failureLabel: t('menu.saveFailed'),
            label: t('menu.download'), disabled: !available, run: () => save(source, 'download') },
        ] : [],
        ...actions.canSaveAs ? [
          { id: 'saveAs', icon: { key: 'file-actions.save' }, failureLabel: t('menu.saveFailed'), label: t('menu.saveAs'),
            disabled: !available, run: () => save(source, 'saveAs') },
        ] : [],
      ]
    },
  }), 'file actions: file menu')
  ctx.effect(() => ctx.contextMenus.register({
    id: 'file-actions.image', target: 'image', order: 100,
    resolve: (target) => {
      const { sessionId, path } = target
      const name = target.name ?? path?.split(/[\\/]/u).pop()
      const mediaType = target.mediaType || mime.getType(name ?? target.url) || undefined
      const source: FileActionSource = {
        ...target,
        ...(name === undefined ? {} : { name }),
        ...(mediaType === undefined ? {} : { mediaType }),
        ...(path === undefined || sessionId === undefined || target.url.startsWith('blob:') ? {} : {
          read: read(sessionId, path, mediaType ?? '', 'Original image unavailable'),
        }),
      }
      return [
        { id: 'copy', icon: { key: 'file-actions.copy' }, failureLabel: t('menu.copyFailed'), label: t('menu.copyImage'), run: () => copy(source) },
        { id: 'download', icon: { key: 'file-actions.download' }, failureLabel: t('menu.saveFailed'), label: t('menu.download'), run: () => save(source, 'download') },
        ...actions.canSaveAs ? [
          { id: 'saveAs', icon: { key: 'file-actions.save' }, failureLabel: t('menu.saveFailed'), label: t('menu.saveAs'),
            run: () => save(source, 'saveAs') },
        ] : [],
      ]
    },
  }), 'file actions: image menu')
}
