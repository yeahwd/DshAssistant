/** Native playback for complete workspace MP3 and MP4 files. */
import type { Context } from '@deepseek-ai/cordis'
import { useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { DocumentPreviewProps } from './document/contract.ts'
import { hostFileOf } from './rpc.ts'
import { LoadingIndicator } from './LoadingIndicator.tsx'
import css from './Media.module.css'

function MediaBody({ content, resourceAddress, t }: DocumentPreviewProps & PropsLocale<'sidebarDocumentPreview'>) {
  const audio = hostFileOf(resourceAddress).path.toLowerCase().endsWith('.mp3')
  const data = content.kind === 'bytes' ? content.data : undefined
  const [source, setSource] = useState<{ data: Uint8Array<ArrayBuffer>; url: string; audio: boolean }>()
  const [failed, setFailed] = useState<string>()
  useEffect(() => {
    if (!data) return
    const url = URL.createObjectURL(new Blob([data], { type: audio ? 'audio/mpeg' : 'video/mp4' }))
    setSource({ data, url, audio })
    return () => { URL.revokeObjectURL(url) }
  }, [data, audio])
  if (!data || !source || source.data !== data || source.audio !== audio) return <LoadingIndicator label={t('loading')} />
  if (failed === source.url) return <p role="alert">{t('unsupportedFile')}</p>
  const props = { controls: true, src: source.url, className: css.player, onError: () => { setFailed(source.url) } }
  return audio ? <audio {...props} /> : <video {...props} playsInline />
}

/**
 * Register scoped media capabilities.
 * @param ctx - Document registry and keyed sidebar slot owner.
 */
export function apply(ctx: Context): void {
  const id = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/media'
  const t = ctx.locale.bind('sidebarDocumentPreview')
  const extensions = ['mp3', 'mp4']
  ctx.effect(() => ctx.documentPreviews.register({ id, extensions, binaryExtensions: extensions, priority: 'builtin', title: () => t('viewer.media'), loading: 'bytes-complete', wrap: false }))
  ctx.effect(() => ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register(
    { name: 'sidebar.right.tab.document', key: id, locale: 'sidebarDocumentPreview' }, MediaBody,
  )))
}
