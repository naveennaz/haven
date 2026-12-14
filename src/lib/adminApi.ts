const SESSION_STORAGE_KEY = 'haven_admin_session'

export type HealthResponse = {
  ok: boolean
  r2Configured: boolean
  adminConfigured: boolean
  missing: string[]
  bucket: string
  endpoint: string
  publicUrlBase: string | null
}

export type ListedObject = {
  key: string
  size: number
  lastModified: string | null
  publicUrl: string | null
}

export type MediaKind = 'image' | 'video' | null

const IMAGE_EXT = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'avif',
  'bmp',
  'tif',
  'tiff',
  'heic',
  'heif',
])

const VIDEO_EXT = new Set([
  'mp4',
  'webm',
  'mov',
  'm4v',
  'avi',
  'mkv',
  'ogv',
])

function extensionOf(key: string): string {
  const base = key.split('/').pop() || key
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return ''
  return base.slice(dot + 1).toLowerCase()
}

export function mediaKindForKey(key: string): MediaKind {
  const ext = extensionOf(key)
  if (IMAGE_EXT.has(ext)) return 'image'
  if (VIDEO_EXT.has(ext)) return 'video'
  return null
}

function encodeObjectKeyPath(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

/** Same scheme as gallery / server: public base or /api/media/... proxy. */
export function mediaUrlForKey(key: string, publicUrlBase?: string | null): string {
  const encoded = encodeObjectKeyPath(key)
  const base = publicUrlBase?.replace(/\/+$/, '') || null
  if (base) return `${base}/${encoded}`
  return `/api/media/${encoded}`
}

/**
 * Same-origin download URL with Content-Disposition: attachment.
 * Works for public and proxy media modes (always goes through the API).
 */
export function downloadUrlForKey(key: string): string {
  return `/api/download/${encodeObjectKeyPath(key)}`
}

export function downloadFilenameForKey(key: string): string {
  const base = key.split('/').pop() || key
  return base.trim() || 'download'
}

export function previewUrlForObject(
  object: ListedObject,
  publicUrlBase?: string | null,
): string {
  return object.publicUrl || mediaUrlForKey(object.key, publicUrlBase)
}

export type PrefixCover = {
  coverKey: string
  coverUrl: string
  source: 'meta' | 'object'
}

export type ListObjectsResponse = {
  objects: ListedObject[]
  /** Common prefixes (folders) under the current prefix when delimiter is used. */
  prefixes: string[]
  /**
   * Cover preview per folder prefix: configured album thumbnail, else first
   * image under that prefix. Null when the folder has no image (empty / video-only).
   */
  prefixCovers: Record<string, PrefixCover | null>
  prefix: string
  isTruncated: boolean
  nextContinuationToken: string | null
}

export function getStoredSessionToken(): string {
  return sessionStorage.getItem(SESSION_STORAGE_KEY) || ''
}

export function setStoredSessionToken(token: string): void {
  if (token) {
    sessionStorage.setItem(SESSION_STORAGE_KEY, token)
  } else {
    sessionStorage.removeItem(SESSION_STORAGE_KEY)
  }
}

export function clearStoredSessionToken(): void {
  sessionStorage.removeItem(SESSION_STORAGE_KEY)
}

async function parseError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as {
      error?: string
      hint?: string
      missing?: string[]
    }
    const parts = [data.error, data.hint]
    if (data.missing?.length) {
      parts.push(`Missing: ${data.missing.join(', ')}`)
    }
    return parts.filter(Boolean).join(' — ') || res.statusText
  } catch {
    return res.statusText || 'Request failed'
  }
}

function authHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
  }
}

export async function loginAdmin(
  username: string,
  password: string,
): Promise<{ token: string }> {
  const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  if (!res.ok) {
    throw new Error(await parseError(res))
  }
  const data = (await res.json()) as { token?: string }
  if (!data.token) {
    throw new Error('Login succeeded but no session token was returned')
  }
  return { token: data.token }
}

export async function logoutAdmin(token: string): Promise<void> {
  try {
    await fetch('/api/logout', {
      method: 'POST',
      headers: authHeaders(token),
    })
  } catch {
    // Best-effort; local session is cleared by the caller either way.
  }
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health')
  if (!res.ok) {
    throw new Error(await parseError(res))
  }
  const data = (await res.json()) as Partial<HealthResponse> & {
    ok: boolean
  }
  return {
    ok: data.ok,
    r2Configured: Boolean(data.r2Configured),
    adminConfigured: data.adminConfigured !== false,
    missing: Array.isArray(data.missing) ? data.missing : [],
    bucket: data.bucket || 'haven',
    endpoint: data.endpoint || '',
    publicUrlBase: data.publicUrlBase ?? null,
  }
}

export async function fetchStatus(token: string): Promise<{
  configured: boolean
  missing: string[]
  bucket: string
  publicUrlBase: string | null
}> {
  const res = await fetch('/api/status', {
    headers: authHeaders(token),
  })
  if (!res.ok) {
    throw new Error(await parseError(res))
  }
  return (await res.json()) as {
    configured: boolean
    missing: string[]
    bucket: string
    publicUrlBase: string | null
  }
}

/** List all objects under a prefix (server paginates R2 continuation tokens). */
export async function listBucketObjects(
  token: string,
  options: { prefix?: string } = {},
): Promise<ListObjectsResponse> {
  const params = new URLSearchParams()
  params.set('all', '1')
  if (options.prefix) params.set('prefix', options.prefix)

  const res = await fetch(`/api/objects?${params.toString()}`, {
    headers: authHeaders(token),
  })
  if (!res.ok) {
    throw new Error(await parseError(res))
  }
  const data = (await res.json()) as ListObjectsResponse
  const rawCovers =
    data.prefixCovers && typeof data.prefixCovers === 'object'
      ? data.prefixCovers
      : {}
  const prefixCovers: Record<string, PrefixCover | null> = {}
  for (const [folderPrefix, cover] of Object.entries(rawCovers)) {
    if (
      cover &&
      typeof cover.coverKey === 'string' &&
      typeof cover.coverUrl === 'string'
    ) {
      prefixCovers[folderPrefix] = {
        coverKey: cover.coverKey,
        coverUrl: cover.coverUrl || mediaUrlForKey(cover.coverKey),
        source: cover.source === 'meta' ? 'meta' : 'object',
      }
    } else {
      prefixCovers[folderPrefix] = null
    }
  }
  return {
    ...data,
    prefixes: Array.isArray(data.prefixes) ? data.prefixes : [],
    prefixCovers,
    objects: (data.objects || []).map((object) => ({
      ...object,
      // Older APIs may omit publicUrl in proxy mode — always fill a viewable URL.
      publicUrl: object.publicUrl || mediaUrlForKey(object.key),
    })),
  }
}

export async function deleteBucketObject(
  token: string,
  key: string,
): Promise<{ key: string }> {
  const encodedKey = key
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')
  const res = await fetch(`/api/objects/${encodedKey}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  })
  if (!res.ok) {
    throw new Error(await parseError(res))
  }
  const data = (await res.json()) as { key?: string }
  return { key: data.key || key }
}

export async function deleteBucketPrefix(
  token: string,
  prefix: string,
): Promise<{ prefix: string; deleted: number }> {
  const res = await fetch('/api/prefixes', {
    method: 'DELETE',
    headers: {
      ...authHeaders(token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ prefix }),
  })
  if (!res.ok) {
    throw new Error(await parseError(res))
  }
  const data = (await res.json()) as { prefix?: string; deleted?: number }
  return {
    prefix: data.prefix || prefix,
    deleted: typeof data.deleted === 'number' ? data.deleted : 0,
  }
}

export type HavenMeta = {
  heroImageKey: string | null
  featuredAlbumIds: string[]
  albumThumbnails: Record<string, string>
}

export type HavenMetaResponse = {
  meta: HavenMeta
  key: string
  heroImageUrl: string | null
}

function normalizeAlbumThumbnails(
  value: unknown,
): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [rawAlbumId, rawKey] of Object.entries(
    value as Record<string, unknown>,
  )) {
    if (typeof rawKey !== 'string') continue
    const albumId = rawAlbumId.trim().replace(/^\/+|\/+$/g, '')
    const imageKey = rawKey.trim().replace(/^\/+/, '')
    if (!albumId || !imageKey) continue
    out[albumId] = imageKey
  }
  return out
}

function normalizeClientHavenMeta(meta: Partial<HavenMeta> | undefined): HavenMeta {
  return {
    heroImageKey:
      typeof meta?.heroImageKey === 'string' && meta.heroImageKey
        ? meta.heroImageKey
        : null,
    featuredAlbumIds: Array.isArray(meta?.featuredAlbumIds)
      ? meta.featuredAlbumIds.filter(
          (id): id is string => typeof id === 'string' && Boolean(id.trim()),
        )
      : [],
    albumThumbnails: normalizeAlbumThumbnails(meta?.albumThumbnails),
  }
}

export async function fetchHavenMeta(token: string): Promise<HavenMetaResponse> {
  const res = await fetch('/api/meta', {
    headers: authHeaders(token),
  })
  if (!res.ok) {
    throw new Error(await parseError(res))
  }
  const data = (await res.json()) as Partial<HavenMetaResponse>
  return {
    key: data.key || '.haven/meta.json',
    heroImageUrl:
      typeof data.heroImageUrl === 'string' && data.heroImageUrl
        ? data.heroImageUrl
        : null,
    meta: normalizeClientHavenMeta(data.meta),
  }
}

export async function saveHavenMeta(
  token: string,
  meta: HavenMeta,
): Promise<HavenMetaResponse> {
  const res = await fetch('/api/meta', {
    method: 'PUT',
    headers: {
      ...authHeaders(token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      heroImageKey: meta.heroImageKey,
      featuredAlbumIds: meta.featuredAlbumIds,
      albumThumbnails: meta.albumThumbnails,
    }),
  })
  if (!res.ok) {
    throw new Error(await parseError(res))
  }
  const data = (await res.json()) as Partial<HavenMetaResponse> & { ok?: boolean }
  return {
    key: data.key || '.haven/meta.json',
    heroImageUrl:
      typeof data.heroImageUrl === 'string' && data.heroImageUrl
        ? data.heroImageUrl
        : null,
    meta: normalizeClientHavenMeta(data.meta),
  }
}

/**
 * Album prefix convention (aligned with server/albums.ts):
 * - `albums/{slug}/...` → album id `albums/{slug}`
 * - `{slug}/...` → album id `{slug}`
 * - root-level files → album id `_ungrouped`
 */
export function albumPrefixForKey(key: string): string {
  const cleaned = key.replace(/^\/+/, '')
  const parts = cleaned.split('/').filter(Boolean)
  if (parts.length < 2) return '_ungrouped'
  if (parts[0] === 'albums' && parts.length >= 3) {
    return `albums/${parts[1]}`
  }
  return parts[0]
}

/** Album id for a browse folder prefix (`albums/japan-2024/` → `albums/japan-2024`). */
export function albumIdFromFolderPrefix(folderPrefix: string): string {
  return folderPrefix.replace(/^\/+|\/+$/g, '')
}

export type UploadProgressEvent = {
  loaded: number
  total: number
  percent: number
}

export function uploadFileToR2(options: {
  token: string
  file: File
  relativeKey: string
  prefix?: string
  signal?: AbortSignal
  onProgress?: (event: UploadProgressEvent) => void
}): Promise<{ key: string }> {
  const { token, file, relativeKey, prefix = '', signal, onProgress } = options

  return new Promise((resolve, reject) => {
    const params = new URLSearchParams()
    params.set('key', relativeKey)
    if (prefix.trim()) params.set('prefix', prefix.trim())

    const xhr = new XMLHttpRequest()
    xhr.open('PUT', `/api/upload?${params.toString()}`)
    xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.setRequestHeader(
      'Content-Type',
      file.type || 'application/octet-stream',
    )

    const onAbort = () => {
      xhr.abort()
    }

    if (signal) {
      if (signal.aborted) {
        reject(new DOMException('Upload aborted', 'AbortError'))
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || !onProgress) return
      const percent = Math.round((event.loaded / event.total) * 100)
      onProgress({
        loaded: event.loaded,
        total: event.total,
        percent,
      })
    }

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort)
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText) as { key: string }
          resolve({ key: data.key })
        } catch {
          resolve({ key: relativeKey })
        }
        return
      }

      try {
        const data = JSON.parse(xhr.responseText) as {
          error?: string
          hint?: string
          missing?: string[]
        }
        const parts = [data.error, data.hint]
        if (data.missing?.length) {
          parts.push(`Missing: ${data.missing.join(', ')}`)
        }
        reject(new Error(parts.filter(Boolean).join(' — ') || xhr.statusText))
      } catch {
        reject(new Error(xhr.statusText || 'Upload failed'))
      }
    }

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort)
      reject(new Error('Network error during upload'))
    }

    xhr.onabort = () => {
      signal?.removeEventListener('abort', onAbort)
      reject(new DOMException('Upload aborted', 'AbortError'))
    }

    xhr.send(file)
  })
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`
}
