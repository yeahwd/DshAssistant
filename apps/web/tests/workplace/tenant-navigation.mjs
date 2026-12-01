/** Open a company menu destination using its visible desktop or mobile disclosure. */
export async function openTenantPage(page, id) {
  const mobile = page.locator('aside>.mobile-nav')
  const small = await mobile.isVisible()
  if (small && !(await mobile.evaluate((el) => el.open))) await mobile.locator(':scope>summary').click()
  const rail = small ? mobile.locator('nav') : page.locator('aside>nav')
  const control = rail
    .locator('form')
    .filter({ has: page.locator('input[name="screen"][value="' + id + '"]') })
    .getByRole('button', { includeHidden: true })
  if (!(await control.isVisible())) await control.locator('xpath=ancestor::details[1]/summary').click()
  await control.click()
}
