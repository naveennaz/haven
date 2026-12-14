import cors from 'cors'
import express, { type Response } from 'express'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import {
  getGalleryAlbum,
  listFeaturedGalleryAlbums,
  resolvePrefixCovers,
} from './albums.ts'
import {
  createSessionToken,
  requireAdmin,
  revokeSessionToken,
  verifyAdminCredentials,
} from './auth.ts'
import {
  getAdminAuthStatus,
  getConfigStatus,
  getR2ConfigStatus,
} from './env.ts'
import {
  HAVEN_META_KEY,
  heroImageUrlFromMeta,
  normalizeHavenMeta,
  readHavenMeta,
  writeHavenMeta,
} from './meta.ts'
import {
  deleteObject,
  deletePrefix,
  getObject,
  listAllObjects,
  listObjects,
  normalizeObjectKey,
  uploadObject,
} from './r2.ts'

const app = express()
const port = Number(process.env.PORT || 8787)
const isProduction = process.env.NODE_ENV === 'production'
const distPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const serveSpa = isProduction && existsSync(distPath)

app.use(cors({ origin: true }))
app.use(express.json({ limit: '1mb' }))

function requireR2(res: Response): boolean {
  const status = getR2ConfigStatus()
  if (!status.configured) {
    res.status(503).json({
      error: 'R2 is not configured',
      missing: status.missing,
      hint: 'Fill R2 credentials in .env, then restart the API.',
    })
    return false
  }
  return true
}

function paramPath(value: unknown): string {
  if (Array.isArray(value)) {
    return value
      .map((part) => decodeURIComponent(String(part)))
      .join('/')
  }
  if (typeof value === 'string') return decodeURIComponent(value)
  return ''
}

app.get('/api/health', (_req, res) => {
  const { r2, admin, missing } = getConfigStatus()
  res.json({
    ok: true,
    r2Configured: r2.configured,
    adminConfigured: admin.configured,
    missing,
    bucket: r2.bucket,
    endpoint: r2.endpoint ? '[set]' : '',
    publicUrlBase: r2.publicUrlBase,
  })
})

/**
 * Public gallery: featured albums only (from `.haven/meta.json`) plus hero URL.
 * Empty featuredAlbumIds → empty list (not a silent dump of every folder).
 */
app.get('/api/albums', async (_req, res) => {
  if (!requireR2(res)) return

  try {
    const { albums, meta } = await listFeaturedGalleryAlbums()
    res.json({
      albums,
      heroImageKey: meta.heroImageKey,
      heroImageUrl: heroImageUrlFromMeta(meta),
      featuredAlbumIds: meta.featuredAlbumIds,
      mediaUrlMode: getR2ConfigStatus().publicUrlBase ? 'public' : 'proxy',
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'List albums failed'
    res.status(500).json({ error: message })
  }
})

/** Admin: read gallery meta (featured albums + hero + album thumbnails). */
app.get('/api/meta', requireAdmin, async (_req, res) => {
  if (!requireR2(res)) return

  try {
    const meta = await readHavenMeta()
    res.json({
      meta,
      key: HAVEN_META_KEY,
      heroImageUrl: heroImageUrlFromMeta(meta),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Read meta failed'
    res.status(500).json({ error: message })
  }
})

/** Admin: write gallery meta (full replace of featured + hero + thumbnails). */
app.put('/api/meta', requireAdmin, async (req, res) => {
  if (!requireR2(res)) return

  try {
    const meta = await writeHavenMeta(normalizeHavenMeta(req.body))
    res.json({
      ok: true,
      meta,
      key: HAVEN_META_KEY,
      heroImageUrl: heroImageUrlFromMeta(meta),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Write meta failed'
    res.status(500).json({ error: message })
  }
})

// Wildcard so nested prefixes work: /api/albums/albums/japan-2024
app.get('/api/albums/*id', async (req, res) => {
  if (!requireR2(res)) return

  try {
    const id = paramPath(req.params.id).replace(/^\/+|\/+$/g, '')
    const album = await getGalleryAlbum(id)
    if (!album) {
      res.status(404).json({ error: 'Album not found', id })
      return
    }
    res.json({
      album,
      mediaUrlMode: getR2ConfigStatus().publicUrlBase ? 'public' : 'proxy',
    })
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Get album failed'
    res.status(500).json({ error: message })
  }
})

function filenameFromObjectKey(key: string): string {
  const base = key.split('/').pop() || key
  return base.trim() || 'download'
}

/** RFC 5987 Content-Disposition so browsers save with the object basename. */
function contentDispositionAttachment(filename: string): string {
  const fallback = filename
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\]/g, '_')
  const encoded = encodeURIComponent(filename).replace(
    /['()]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`
}

type StreamMediaOptions = {
  key: string
  range?: string
  asAttachment?: boolean
}

async function streamMediaObject(
  res: Response,
  options: StreamMediaOptions,
): Promise<void> {
  const { key, range, asAttachment = false } = options
  const object = await getObject({ key, range: asAttachment ? undefined : range })
  const contentType = object.ContentType || 'application/octet-stream'

  res.status(object.ContentRange ? 206 : 200)
  res.setHeader('Content-Type', contentType)
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader(
    'Cache-Control',
    asAttachment ? 'private, no-store' : 'public, max-age=3600',
  )
  if (asAttachment) {
    res.setHeader(
      'Content-Disposition',
      contentDispositionAttachment(filenameFromObjectKey(key)),
    )
  }
  if (typeof object.ContentLength === 'number') {
    res.setHeader('Content-Length', String(object.ContentLength))
  }
  if (object.ContentRange) {
    res.setHeader('Content-Range', object.ContentRange)
  }
  if (object.ETag) {
    res.setHeader('ETag', object.ETag)
  }
  if (object.LastModified) {
    res.setHeader('Last-Modified', object.LastModified.toUTCString())
  }

  const body = object.Body as Readable | undefined
  if (!body || typeof body.pipe !== 'function') {
    res.status(500).json({ error: 'Empty media body' })
    return
  }
  body.pipe(res)
}

/**
 * R2 proxy for private buckets (default when R2_PUBLIC_URL_BASE is unset).
 * Supports Range so HTML5 video seeking works. Pass ?download=1 to force
 * Content-Disposition: attachment (same as /api/download).
 */
app.get('/api/media/*key', async (req, res) => {
  if (!requireR2(res)) return

  const key = paramPath(req.params.key).replace(/^\/+/, '')
  if (!key || key.includes('..')) {
    res.status(400).json({ error: 'Invalid media key' })
    return
  }

  const asAttachment =
    req.query.download === '1' ||
    req.query.download === 'true' ||
    req.query.download === ''

  try {
    const range = asAttachment ? undefined : req.header('range') || undefined
    await streamMediaObject(res, { key, range, asAttachment })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Media fetch failed'
    const notFound =
      typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      (error.name === 'NoSuchKey' || error.name === 'NotFound')
    if (!res.headersSent) {
      res.status(notFound ? 404 : 500).json({ error: message })
    }
  }
})

/** Public download proxy — always attachment; unauthenticated like /api/media. */
app.get('/api/download/*key', async (req, res) => {
  if (!requireR2(res)) return

  const key = paramPath(req.params.key).replace(/^\/+/, '')
  if (!key || key.includes('..')) {
    res.status(400).json({ error: 'Invalid media key' })
    return
  }

  try {
    await streamMediaObject(res, { key, asAttachment: true })
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Download failed'
    const notFound =
      typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      (error.name === 'NoSuchKey' || error.name === 'NotFound')
    if (!res.headersSent) {
      res.status(notFound ? 404 : 500).json({ error: message })
    }
  }
})

app.post('/api/login', (req, res) => {
  const authStatus = getAdminAuthStatus()
  if (!authStatus.configured) {
    res.status(503).json({
      error: 'Admin is not configured',
      missing: authStatus.missing,
      hint: 'Set ADMIN_USERNAME and ADMIN_PASSWORD in .env, then restart the API.',
    })
    return
  }

  const username =
    typeof req.body?.username === 'string' ? req.body.username.trim() : ''
  const password =
    typeof req.body?.password === 'string' ? req.body.password : ''

  if (!username || !password) {
    res.status(400).json({
      error: 'Username and password are required',
    })
    return
  }

  if (!verifyAdminCredentials(username, password)) {
    res.status(401).json({
      error: 'Invalid username or password',
    })
    return
  }

  const token = createSessionToken()
  res.json({
    ok: true,
    token,
    expiresInSeconds: 60 * 60 * 24,
  })
})

app.post('/api/logout', requireAdmin, (req, res) => {
  const auth = req.header('authorization')?.trim() || ''
  const match = auth.match(/^Bearer\s+(.+)$/i)
  const token = match?.[1]?.trim()
  if (token) revokeSessionToken(token)
  res.json({ ok: true })
})

app.get('/api/status', requireAdmin, (_req, res) => {
  const status = getR2ConfigStatus()
  const admin = getAdminAuthStatus()
  res.json({
    configured: status.configured,
    adminConfigured: admin.configured,
    missing: [...admin.missing, ...status.missing],
    bucket: status.bucket,
    endpoint: status.endpoint ? '[set]' : '',
    publicUrlBase: status.publicUrlBase,
  })
})

app.get('/api/objects', requireAdmin, async (req, res) => {
  const status = getR2ConfigStatus()
  if (!status.configured) {
    res.status(503).json({
      error: 'R2 is not configured',
      missing: status.missing,
      hint: 'Fill R2 credentials in .env, then restart the API.',
    })
    return
  }

  try {
    const prefix = typeof req.query.prefix === 'string' ? req.query.prefix : ''
    const fetchAll =
      req.query.all === '1' ||
      req.query.all === 'true' ||
      req.query.all === 'yes'
    const continuationToken =
      typeof req.query.continuationToken === 'string'
        ? req.query.continuationToken
        : undefined
    const maxKeys =
      typeof req.query.maxKeys === 'string'
        ? Number(req.query.maxKeys)
        : undefined

    // Folder-aware listing: CommonPrefixes + objects at this prefix only.
    // `all=1` paginates server-side so continuation tokens never leave R2↔API.
    // prefixCovers: album thumbnail override, else first image under each folder.
    if (fetchAll) {
      const result = await listAllObjects({
        prefix,
        delimiter: '/',
        pageSize: 1000,
      })
      const prefixCovers = await resolvePrefixCovers(result.prefixes)
      res.json({
        objects: result.objects,
        prefixes: result.prefixes,
        prefixCovers,
        prefix,
        isTruncated: result.isTruncated,
        nextContinuationToken: null,
      })
      return
    }

    const result = await listObjects({
      prefix,
      continuationToken,
      delimiter: '/',
      maxKeys:
        typeof maxKeys === 'number' && Number.isFinite(maxKeys)
          ? Math.min(Math.max(maxKeys, 1), 1000)
          : 1000,
    })
    const prefixCovers = await resolvePrefixCovers(result.prefixes)
    res.json({ ...result, prefixCovers })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'List failed'
    res.status(500).json({ error: message })
  }
})

app.delete('/api/objects/*key', requireAdmin, async (req, res) => {
  if (!requireR2(res)) return

  const key = paramPath(req.params.key).replace(/^\/+/, '')
  if (!key || key.includes('..')) {
    res.status(400).json({ error: 'Invalid object key' })
    return
  }

  try {
    const result = await deleteObject({ key })
    res.json({ ok: true, key: result.key })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Delete failed'
    res.status(500).json({ error: message })
  }
})

/** Delete all objects under a folder prefix (ListObjectsV2 + batched DeleteObjects). */
app.delete('/api/prefixes', requireAdmin, async (req, res) => {
  if (!requireR2(res)) return

  const raw =
    typeof req.body?.prefix === 'string'
      ? req.body.prefix
      : typeof req.query.prefix === 'string'
        ? req.query.prefix
        : ''

  if (!raw.trim() || raw.includes('..')) {
    res.status(400).json({ error: 'Invalid prefix' })
    return
  }

  try {
    const result = await deletePrefix({ prefix: raw })
    res.json({ ok: true, prefix: result.prefix, deleted: result.deleted })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Delete failed'
    const status = message === 'Prefix is required' ? 400 : 500
    res.status(status).json({ error: message })
  }
})

app.put('/api/upload', requireAdmin, async (req, res) => {
  const status = getR2ConfigStatus()
  if (!status.configured) {
    res.status(503).json({
      error: 'R2 is not configured',
      missing: status.missing,
      hint: 'Fill R2 credentials in .env, then restart the API.',
    })
    return
  }

  const rawKey = typeof req.query.key === 'string' ? req.query.key : ''
  const rawPrefix =
    typeof req.query.prefix === 'string' ? req.query.prefix : ''

  try {
    const key = normalizeObjectKey(rawKey, rawPrefix)
    const contentType = req.header('content-type') || 'application/octet-stream'
    const contentLengthHeader = req.header('content-length')
    const contentLength = contentLengthHeader
      ? Number(contentLengthHeader)
      : undefined

    await uploadObject({
      key,
      body: req,
      contentType,
      contentLength,
    })

    res.json({ ok: true, key })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Upload failed'
    if (!res.headersSent) {
      res.status(400).json({ error: message })
    }
  }
})

if (serveSpa) {
  app.use(
    express.static(distPath, {
      index: false,
      maxAge: '1h',
      fallthrough: true,
    }),
  )

  // SPA fallback for client routes such as /admin (API routes already matched above).
  app.get('/{*path}', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      next()
      return
    }
    res.sendFile(join(distPath, 'index.html'), (error) => {
      if (error) next(error)
    })
  })
}

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' })
})

app.listen(port, () => {
  const status = getR2ConfigStatus()
  const admin = getAdminAuthStatus()
  console.log(
    `Haven ${serveSpa ? 'app' : 'API'} listening on http://localhost:${port}`,
  )
  if (serveSpa) {
    console.log(`Serving SPA from ${distPath}`)
  }
  if (!admin.configured) {
    console.warn(
      `Admin auth not configured. Missing: ${admin.missing.join(', ')}`,
    )
  }
  if (!status.configured) {
    console.warn(`R2 not fully configured. Missing: ${status.missing.join(', ')}`)
  } else {
    console.log(`R2 bucket ready: ${status.bucket}`)
  }
})
