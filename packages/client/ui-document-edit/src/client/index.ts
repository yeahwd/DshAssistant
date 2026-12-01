/** Optional editor in the existing file viewer selector. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createElement } from 'react'
import { WordEditor } from './WordEditor.tsx'
import { Editor } from './Editor.tsx'
import { en, zh, type EditKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { documentEdit: EditKey }
}
/** Editor requires the file viewer and the generated editing Remote. */
export const inject = ['documentPreviews', 'slots', 'locale', 'remote', 'remote.documentEdit']

/**
 * Register the Markdown editor in the file viewer.
 * @param ctx Browser plugin context.
 */
export function apply(ctx: Context): void {
  const id = '@deepseek-ai/dsh-client-ui-document-edit'
  ctx.effect(() => ctx.locale.register('documentEdit', { en, zh }))
  const t = ctx.locale.bind('documentEdit')
  ctx.effect(() => ctx.documentPreviews.register({ id, extensions: ['md', 'markdown'], title: () => t('title'), priority: 'builtin', loading: 'renderer', wrap: false }))
  ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register({
    name: 'sidebar.right.tab.document', key: id, locale: 'documentEdit',
    inject: () => ({ api: ctx.remote.documentEdit }),
  }, Editor))
  const word = id + '.word'
  ctx.effect(() => ctx.documentPreviews.register({ id: word, extensions: ['docx'], title: () => t('wordTitle'), priority: 'builtin', loading: 'renderer', wrap: false }))
  ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register({
    name: 'sidebar.right.tab.document', key: word, locale: 'documentEdit', inject: () => ({ api: ctx.remote.documentEdit }),
  }, WordEditor))
  const workbook = id + '.workbook'
  ctx.effect(() => ctx.documentPreviews.register({ id: workbook, extensions: ['xlsx'], title: () => t('sheetTitle'), priority: 'builtin', loading: 'renderer', wrap: false }))
  ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register({
    name: 'sidebar.right.tab.document', key: workbook, locale: 'documentEdit', inject: () => ({ api: ctx.remote.documentEdit }),
  }, (props: Parameters<typeof WordEditor>[0]) => createElement(WordEditor, { ...props, workbook: true })))

  const slides = id + '.presentation'
  ctx.effect(() => ctx.documentPreviews.register({ id: slides, extensions: ['pptx'], title: () => t('slideTitle'), priority: 'builtin', loading: 'renderer', wrap: false }))
  ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register({
    name: 'sidebar.right.tab.document', key: slides, locale: 'documentEdit', inject: () => ({ api: ctx.remote.documentEdit }),
  }, (props: Parameters<typeof WordEditor>[0]) => createElement(WordEditor, { ...props, presentation: true })))
}
