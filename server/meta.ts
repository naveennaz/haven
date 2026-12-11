import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { getR2ConfigStatus } from './env.ts'
import { getBucket, getS3Client, mediaUrlForKey } from './r2.ts'

/** Gallery settings stored at the bucket root (not shown as media). */
export const HAVEN_META_KEY = '.haven/meta.json'

export type HavenMeta = {
  heroImageKey: string | null
  featuredAlbumIds: string[]
  /** Album id → R2 object key used as public cover/thumbnail. */
  albumThumbnails: Record<string, string>
}

export const EMPTY_HAVEN_META: HavenMeta = {
  heroImageKey: null,
  featuredAlbumIds: [],
  albumThumbnails: {},
}

function isNoSuchKey(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error.name === 'NoSuchKey' || error.name === 'NotFound')
  )
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const id = entry.trim().replace(/^\/+|\/+$/g, '')
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

function asAlbumThumbnailMap(value: unknown): Record<string, string> {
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

export function normalizeHavenMeta(raw: unknown): HavenMeta {
  if (!raw || typeof raw !== 'object') {
    return {
      heroImageKey: null,
      featuredAlbumIds: [],
      albumThumbnails: {},
    }
  }

  const record = raw as Record<string, unknown>
  const heroRaw = record.heroImageKey
  let heroImageKey: string | null = null
  if (typeof heroRaw === 'string') {
    const cleaned = heroRaw.trim().replace(/^\/+/, '')
    heroImageKey = cleaned || null
  }

  return {
    heroImageKey,
    featuredAlbumIds: asStringArray(record.featuredAlbumIds),
    albumThumbnails: asAlbumThumbnailMap(record.albumThumbnails),
  }
}

async function bodyToString(body: unknown): Promise<string> {
  if (!body) return ''
  if (typeof body === 'string') return body
  if (Buffer.isBuffer(body)) return body.toString('utf8')
  if (body instanceof Uint8Array) return Buffer.from(body).toString('utf8')

  // AWS SDK v3 often returns a readable stream / web stream / Blob-like.
  if (
    typeof body === 'object' &&
    body !== null &&
    'transformToString' in body &&
    typeof (body as { transformToString: unknown }).transformToString ===
      'function'
  ) {
    return (body as { transformToString: () => Promise<string> }).transformToString()
  }

  return ''
}

/** True for the meta object and anything under `.haven/` (never album media). */
export function isHavenMetaKey(key: string): boolean {
  const cleaned = key.replace(/^\/+/, '')
  return cleaned === HAVEN_META_KEY || cleaned.startsWith('.haven/')
}

export async function readHavenMeta(): Promise<HavenMeta> {
  try {
    const result = await getS3Client().send(
      new GetObjectCommand({
        Bucket: getBucket(),
        Key: HAVEN_META_KEY,
      }),
    )
    const text = await bodyToString(result.Body)
    if (!text.trim()) return { ...EMPTY_HAVEN_META }
    return normalizeHavenMeta(JSON.parse(text) as unknown)
  } catch (error) {
    if (isNoSuchKey(error)) return { ...EMPTY_HAVEN_META }
    throw error
  }
}

export async function writeHavenMeta(meta: HavenMeta): Promise<HavenMeta> {
  const normalized = normalizeHavenMeta(meta)
  const body = `${JSON.stringify(normalized, null, 2)}\n`
  await getS3Client().send(
    new PutObjectCommand({
      Bucket: getBucket(),
      Key: HAVEN_META_KEY,
      Body: body,
      ContentType: 'application/json',
      ContentLength: Buffer.byteLength(body, 'utf8'),
    }),
  )
  return normalized
}

export function heroImageUrlFromMeta(meta: HavenMeta): string | null {
  if (!meta.heroImageKey) return null
  const status = getR2ConfigStatus()
  return mediaUrlForKey(meta.heroImageKey, status.publicUrlBase)
}

/** Album id for a browse folder prefix (`albums/japan-2024/` → `albums/japan-2024`). */
export function albumIdFromFolderPrefix(folderPrefix: string): string {
  return folderPrefix.replace(/^\/+|\/+$/g, '')
}
