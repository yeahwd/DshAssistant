/** Local password provisioning and existing high-entropy credentials use distinct verifiers. */
import { createHash, randomBytes, scryptSync } from 'node:crypto'
import { expect, it } from 'vitest'
import { accountsSchema, localAuthenticator } from '../src/access.ts'

it('verifies a salted password and an existing key in the same directory', async () => {
  const salt = randomBytes(16)
  const password = 'workplace test passphrase'
  const digest = scryptSync(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 })
  const member = { user: 'yu', org: 'north', role: 'admin', passwordHash: 'scrypt-v1:' + salt.toString('hex') + ':' + digest.toString('hex') }
  const key = randomBytes(32).toString('hex')
  const keyDigest = createHash('sha256').update(key).digest('hex')
  const accounts = accountsSchema.parse([member, { user: 'kai', org: 'north', role: 'member', keyDigest }])
  const auth = localAuthenticator(accounts)
  expect(await auth.authenticate('yu', 'wrong')).toBeUndefined()
  expect(await auth.authenticate('yu', password)).toBe('yu')
  expect(await auth.authenticate('kai', key)).toBe('kai')
  expect(await auth.authenticate('kai', password)).toBeUndefined()
  expect(accountsSchema.safeParse([{ ...member, keyDigest }]).success).toBe(false)
  expect(accountsSchema.safeParse([{ ...member, passwordHash: password }]).success).toBe(false)
})
