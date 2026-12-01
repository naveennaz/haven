import { config } from 'dotenv'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
// Prefer .env over inherited shell vars. Quote values that contain `#` (comment
// marker when unquoted) or spaces, e.g. ADMIN_PASSWORD='p@ss#word$1'.
// dotenv does not expand `$VAR` unless dotenv-expand is used; still prefer
// single quotes for passwords so `#` and `$` are never truncated or surprising.
config({ path: resolve(root, '.env'), override: true, quiet: true })

export type R2ConfigStatus = {
  configured: boolean
  missing: string[]
  bucket: string
  endpoint: string
  publicUrlBase: string | null
}

function missingKeys(keys: string[]): string[] {
  return keys.filter((key) => !process.env[key]?.trim())
}

export function getAdminAuthStatus(): {
  configured: boolean
  missing: string[]
} {
  const missing = missingKeys(['ADMIN_USERNAME', 'ADMIN_PASSWORD'])
  return { configured: missing.length === 0, missing }
}

export function getR2ConfigStatus(): R2ConfigStatus {
  const missing = missingKeys([
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET',
    'R2_ENDPOINT',
  ])

  return {
    configured: missing.length === 0,
    missing,
    bucket: process.env.R2_BUCKET?.trim() || 'haven',
    endpoint: process.env.R2_ENDPOINT?.trim() || '',
    publicUrlBase: process.env.R2_PUBLIC_URL_BASE?.trim() || null,
  }
}

export function getConfigStatus() {
  const r2 = getR2ConfigStatus()
  const admin = getAdminAuthStatus()
  return {
    r2,
    admin,
    missing: [...admin.missing, ...r2.missing],
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return value
}
