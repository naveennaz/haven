import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { getAdminAuthStatus } from './env.ts'

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 // 24 hours
const sessions = new Map<string, number>()

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  if (left.length !== right.length) {
    // Compare against self so timing does not short-circuit on length alone.
    timingSafeEqual(left, left)
    return false
  }
  return timingSafeEqual(left, right)
}

function extractBearer(req: Request): string | null {
  const auth = req.header('authorization')?.trim()
  if (!auth) return null
  const bearer = auth.match(/^Bearer\s+(.+)$/i)
  return bearer?.[1]?.trim() || null
}

function pruneExpiredSessions(now = Date.now()): void {
  for (const [token, expiresAt] of sessions) {
    if (expiresAt <= now) sessions.delete(token)
  }
}

export function createSessionToken(): string {
  pruneExpiredSessions()
  const token = randomBytes(32).toString('base64url')
  sessions.set(token, Date.now() + SESSION_TTL_MS)
  return token
}

export function revokeSessionToken(token: string): void {
  sessions.delete(token)
}

export function isValidSessionToken(token: string | null | undefined): boolean {
  if (!token) return false
  pruneExpiredSessions()
  const expiresAt = sessions.get(token)
  if (!expiresAt) return false
  if (expiresAt <= Date.now()) {
    sessions.delete(token)
    return false
  }
  return true
}

export function verifyAdminCredentials(
  username: string,
  password: string,
): boolean {
  const expectedUser = process.env.ADMIN_USERNAME?.trim() || ''
  const expectedPass = process.env.ADMIN_PASSWORD?.trim() || ''
  if (!expectedUser || !expectedPass) return false

  const userOk = safeEqual(username, expectedUser)
  const passOk = safeEqual(password, expectedPass)
  return userOk && passOk
}

export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const authStatus = getAdminAuthStatus()
  if (!authStatus.configured) {
    res.status(503).json({
      error: 'Admin is not configured',
      missing: authStatus.missing,
      hint: 'Set ADMIN_USERNAME and ADMIN_PASSWORD in your .env file, then restart the API server.',
    })
    return
  }

  const provided = extractBearer(req)
  if (!isValidSessionToken(provided)) {
    res.status(401).json({
      error: 'Unauthorized',
      hint: 'Sign in via POST /api/login, then send Authorization: Bearer <session token>.',
    })
    return
  }

  next()
}
