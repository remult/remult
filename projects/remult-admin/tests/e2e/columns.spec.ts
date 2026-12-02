import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const KEY = 'RemultAdmin_2026_11'
const REGEX_STATUS_IN = /status\.in=/
const REGEX_BOM = /^\ufeff/

async function signInAs(page: Page, token: string) {
  await page.addInitScript(
    ([key, token]) =>
      sessionStorage.setItem(key, JSON.stringify({ bearerAuth: token })),
    [KEY, token],
  )
}

const rows = (page: Page) =>
  page.locator('section.table:not(.nested) > .scroll > table > tbody > tr.row')
const header = (page: Page, name: string) =>
  page.locator('section.table:not(.nested) thead').getByRole('button', {
    name,
    exact: true,
  })
const popover = (page: Page) => page.locator('.filter-pop')

async function api(page: Page, path: string) {
  const res = await page.request.get(`/api${path}`, {
    headers: { authorization: 'Bearer admin' },
  })
  expect(res.ok()).toBe(true)
  return res.json()
}

test('ids and relation keys hidden by default, Columns brings them back', async ({
  page,
}) => {
  await signInAs(page, 'admin')
  await page.goto('/#/entity/contacts')
  await expect(rows(page).first()).toBeVisible()
  await expect(header(page, 'Id')).toHaveCount(0)
  await expect(header(page, 'Account Manager Id')).toHaveCount(0)
  await expect(header(page, 'Account Manager')).toHaveCount(1)

  await page.getByRole('button', { name: 'Columns' }).click()
  await page.getByRole('checkbox', { name: 'Id', exact: true }).check()
  await expect(header(page, 'Id')).toHaveCount(1)

  await page.reload()
  await expect(header(page, 'Id')).toHaveCount(1)
})

test('type icon opens the filter on that column; enum values show counts', async ({
  page,
}) => {
  await signInAs(page, 'admin')
  await page.goto('/#/entity/contacts')
  await expect(rows(page).first()).toBeVisible()

  await page.getByRole('button', { name: 'Filter on Status' }).click()
  const cold = popover(page).getByRole('checkbox', { name: 'Cold' })
  await expect(cold).toBeVisible()
  const total = await api(page, '/contacts?status=cold&__action=count')
  await expect(
    popover(page).locator('.option', { hasText: 'Cold' }),
  ).toContainText(String(total.count))
  await cold.check()
  await popover(page).getByRole('button', { name: 'Apply' }).click()
  await expect(page).toHaveURL(REGEX_STATUS_IN)
  await expect(
    page.getByRole('button', { name: 'Filter on Status (filtered)' }),
  ).toBeVisible()
})

test('text filter starts on contains, even after another header', async ({
  page,
}) => {
  await signInAs(page, 'admin')
  await page.goto('/#/entity/contacts')
  await expect(rows(page).first()).toBeVisible()
  await page.getByRole('button', { name: 'Filter on Status' }).click()
  await expect(
    popover(page).getByRole('checkbox', { name: 'Cold' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Filter on First Name' }).click()
  await expect(
    popover(page).getByRole('combobox', { name: 'Operator' }),
  ).toHaveText('contains')
})

test('CSV exports every matching row, value list as label', async ({
  page,
}) => {
  await signInAs(page, 'admin')
  await page.goto('/#/entity/contacts?status.in=["cold"]')
  await expect(rows(page).first()).toBeVisible()
  const { count } = await api(page, '/contacts?status=cold&__action=count')

  await page.getByRole('button', { name: 'CSV' }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download' }).click(),
  ])
  const text = readFileSync((await download.path())!, 'utf8')
  const lines = text.replace(REGEX_BOM, '').trimEnd().split('\r\n')
  expect(lines).toHaveLength(count + 1)
  const cols = lines[0].split(',')
  expect(cols).not.toContain('Id')
  expect(cols).toContain('Status')
  for (const line of lines.slice(1)) expect(line).toContain('Cold')
})
