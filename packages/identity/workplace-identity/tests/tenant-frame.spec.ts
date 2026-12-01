/** Console navigation availability, local editor accessibility and escaped display fields. */
import { expect, it } from 'vitest'
import { tenantNavigation, tenantMenu, tenantPage } from '../src/tenant-menu.ts'
import { tenantTabs, tenantDrawer, tenantFrameZh } from '../src/tenant-frame.ts'

it('keeps help articles out of navigation and distinguishes private deployment pages', async () => {
  const pages = tenantMenu.flatMap<(typeof tenantMenu)[number]['pages'][number]>(row => row.pages)
  expect(new Set(pages.map(page => page.id)).size).toBe(46)
  expect(tenantPage('provision')?.view).toBe('access')
  expect(tenantPage('134416')).toBeUndefined()
  expect(pages.filter(page => page.manual === null).map(page => page.id)).toEqual(['knowledge', 'operations'])
  await expect(JSON.stringify(tenantMenu.map(group => ({
    group: group.zh,
    pages: group.pages.map(page => ({ screen: page.id, title: page.zh, view: page.view, manual: page.manual })),
  })), null, 2) + '\n').toMatchFileSnapshot('./expected/tenant-navigation.json')
})

it('opens only the selected authorized group and keeps member import in the directory', () => {
  const render = (current: string) => tenantNavigation('zh', current, page => page.view === 'members',
    (page, body, selected) => '<button data-screen="' + page.id + '"' + (selected ? ' aria-current="page"' : '') + '>' + body + '</button>')
  const html = render('provision')
  expect(html).toContain('<details class="tenant-category" open>')
  expect(html).toContain('data-screen="directory" aria-current="page"')
  expect(html).not.toContain('模型管理')
  expect(html).not.toContain('data-screen="provision"')
  expect(tenantNavigation('en', '', () => false, () => '')).toBe('')
})

it('keeps tab content and form errors readable before scripting and escapes supplied titles', async () => {
  const html = tenantTabs('模型管理', [{ id: 'models', title: '模型 <A>', content: '<p role="alert">保存失败</p>' }]) +
    tenantDrawer('edit-model', '<script>model</script>', '<form method="post"><input name="name" required></form>', tenantFrameZh)
  expect(html).not.toContain('<script>model</script>')
  expect(html).not.toContain(' hidden')
  expect(html).toContain('aria-controls="models"')
  expect(html).toContain('aria-labelledby="edit-model-title"')
  await expect(html).toMatchFileSnapshot('./expected/tenant-frame.html')
})
