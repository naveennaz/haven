import { getR2ConfigStatus } from './env.ts'
import {
  albumIdFromFolderPrefix,
  isHavenMetaKey,
  readHavenMeta,
  type HavenMeta,
} from './meta.ts'
import {
  listAllObjects,
  listObjects,
  mediaUrlForKey,
  type ListedObject,
} from './r2.ts'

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

export type MediaType = 'image' | 'video'

export type GalleryMediaItem = {
  id: string
  type: MediaType
  src: string
  thumb: string
  alt: string
  width: number
  height: number
  key: string
  lastModified: string | null
}

export type GalleryAlbumSummary = {
  id: string
  title: string
  description: string
  date: string
  location: string
  tags: string[]
  cover: string
  photoCount: number
  videoCount: number
  mediaCount: number
}

export type GalleryAlbum = GalleryAlbumSummary & {
  media: GalleryMediaItem[]
}

function extensionOf(key: string): string {
  const base = key.split('/').pop() || key
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return ''
  return base.slice(dot + 1).toLowerCase()
}

export function mediaTypeForKey(key: string): MediaType | null {
  const ext = extensionOf(key)
  if (IMAGE_EXT.has(ext)) return 'image'
  if (VIDEO_EXT.has(ext)) return 'video'
  return null
}

/**
 * Album prefix convention (aligned with admin "key prefix / album folder"):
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

export function titleFromAlbumId(albumId: string): string {
  if (albumId === '_ungrouped') return 'Ungrouped'
  const slug = albumId.includes('/')
    ? albumId.slice(albumId.lastIndexOf('/') + 1)
    : albumId
  return slug
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function fileAlt(key: string): string {
  const name = key.split('/').pop() || key
  const withoutExt = name.replace(/\.[^.]+$/, '')
  return withoutExt.replace(/[-_]+/g, ' ').trim() || name
}

function toMediaItem(
  object: ListedObject,
  type: MediaType,
  publicUrlBase: string | null,
): GalleryMediaItem {
  const src = object.publicUrl || mediaUrlForKey(object.key, publicUrlBase)
  const isImage = type === 'image'
  return {
    id: object.key,
    type,
    src,
    // No separate posters in R2 yet — images use themselves; videos use empty thumb
    // and the UI falls back to a placeholder frame.
    thumb: isImage ? src : '',
    alt: fileAlt(object.key),
    width: isImage ? 1600 : 1280,
    height: isImage ? 1066 : 720,
    key: object.key,
    lastModified: object.lastModified,
  }
}

function sortByDateDesc(a: GalleryMediaItem, b: GalleryMediaItem): number {
  const aTime = a.lastModified ? Date.parse(a.lastModified) : 0
  const bTime = b.lastModified ? Date.parse(b.lastModified) : 0
  if (aTime !== bTime) return bTime - aTime
  return a.key.localeCompare(b.key)
}

/** Match admin / R2 ListObjects order (lexicographic object key). */
function sortByKeyAsc(a: GalleryMediaItem, b: GalleryMediaItem): number {
  return a.key.localeCompare(b.key)
}

function buildAlbumsFromObjects(objects: ListedObject[]): GalleryAlbum[] {
  const status = getR2ConfigStatus()
  const byAlbum = new Map<string, GalleryMediaItem[]>()

  for (const object of objects) {
    if (!object.key || object.key.endsWith('/')) continue
    if (isHavenMetaKey(object.key)) continue
    const type = mediaTypeForKey(object.key)
    if (!type) continue

    const albumId = albumPrefixForKey(object.key)
    const item = toMediaItem(object, type, status.publicUrlBase)
    const list = byAlbum.get(albumId)
    if (list) list.push(item)
    else byAlbum.set(albumId, [item])
  }

  const albums: GalleryAlbum[] = []

  for (const [id, media] of byAlbum) {
    const photos = media.filter((m) => m.type === 'image')
    const videos = media.filter((m) => m.type === 'video')
    // Cover + album date still prefer newest upload; display order matches admin.
    const newestPhoto = [...photos].sort(sortByDateDesc)[0]
    const newestItem = [...media].sort(sortByDateDesc)[0]
    const coverItem = newestPhoto ?? newestItem
    const newest = newestItem?.lastModified
    const date = newest ? newest.slice(0, 10) : ''

    media.sort(sortByKeyAsc)

    albums.push({
      id,
      title: titleFromAlbumId(id),
      description: '',
      date,
      location: '',
      tags: [],
      // Prefer an image cover; video-only albums leave cover empty for UI fallback.
      cover: coverItem?.type === 'image' ? coverItem.src : '',
      photoCount: photos.length,
      videoCount: videos.length,
      mediaCount: media.length,
      media,
    })
  }

  albums.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date)
    return a.title.localeCompare(b.title)
  })

  return albums
}

/** Build catalog cards without allocating full per-album media arrays. */
function buildAlbumSummariesFromObjects(
  objects: ListedObject[],
): GalleryAlbumSummary[] {
  const status = getR2ConfigStatus()
  type Acc = {
    photoCount: number
    videoCount: number
    coverKey: string | null
    coverTime: number
    newestTime: number
    newestIso: string | null
  }
  const byAlbum = new Map<string, Acc>()

  for (const object of objects) {
    if (!object.key || object.key.endsWith('/')) continue
    if (isHavenMetaKey(object.key)) continue
    const type = mediaTypeForKey(object.key)
    if (!type) continue

    const albumId = albumPrefixForKey(object.key)
    const time = object.lastModified ? Date.parse(object.lastModified) : 0
    let acc = byAlbum.get(albumId)
    if (!acc) {
      acc = {
        photoCount: 0,
        videoCount: 0,
        coverKey: null,
        coverTime: -1,
        newestTime: -1,
        newestIso: null,
      }
      byAlbum.set(albumId, acc)
    }

    if (type === 'image') {
      acc.photoCount += 1
      if (time >= acc.coverTime) {
        acc.coverTime = time
        acc.coverKey = object.key
      }
    } else {
      acc.videoCount += 1
    }

    if (time >= acc.newestTime) {
      acc.newestTime = time
      acc.newestIso = object.lastModified
    }
  }

  const albums: GalleryAlbumSummary[] = []
  for (const [id, acc] of byAlbum) {
    albums.push({
      id,
      title: titleFromAlbumId(id),
      description: '',
      date: acc.newestIso ? acc.newestIso.slice(0, 10) : '',
      location: '',
      tags: [],
      cover: acc.coverKey
        ? mediaUrlForKey(acc.coverKey, status.publicUrlBase)
        : '',
      photoCount: acc.photoCount,
      videoCount: acc.videoCount,
      mediaCount: acc.photoCount + acc.videoCount,
    })
  }

  albums.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date)
    return a.title.localeCompare(b.title)
  })
  return albums
}

export async function listGalleryAlbums(): Promise<GalleryAlbum[]> {
  const { objects } = await listAllObjects()
  return buildAlbumsFromObjects(objects)
}

export async function listGalleryAlbumSummaries(): Promise<GalleryAlbumSummary[]> {
  const { objects } = await listAllObjects()
  return buildAlbumSummariesFromObjects(objects)
}

/**
 * Prefer meta.albumThumbnails[albumId] as cover when set; otherwise keep
 * the newest-image fallback from buildAlbumsFromObjects.
 */
export function applyAlbumCoverOverrides<T extends GalleryAlbumSummary>(
  albums: T[],
  meta: HavenMeta,
): T[] {
  const map = meta.albumThumbnails
  if (!map || Object.keys(map).length === 0) return albums

  const publicUrlBase = getR2ConfigStatus().publicUrlBase
  return albums.map((album) => {
    const thumbKey = map[album.id]
    if (!thumbKey) return album
    return {
      ...album,
      cover: mediaUrlForKey(thumbKey, publicUrlBase),
    }
  })
}

/** Public home catalog: only albums listed in meta.featuredAlbumIds (order preserved). */
export async function listFeaturedGalleryAlbums(
  meta?: HavenMeta,
): Promise<{ albums: GalleryAlbumSummary[]; meta: HavenMeta }> {
  const resolvedMeta = meta ?? (await readHavenMeta())
  const featuredIds = resolvedMeta.featuredAlbumIds
  if (featuredIds.length === 0) {
    return { albums: [], meta: resolvedMeta }
  }

  // List only featured prefixes in parallel — avoids a full-bucket scan and
  // skips building thousands of media items just for catalog cards.
  const listed = await Promise.all(
    featuredIds.map(async (id) => {
      const cleaned = id.replace(/^\/+|\/+$/g, '')
      if (!cleaned || cleaned === '_ungrouped') return null
      const { objects } = await listAllObjects({ prefix: `${cleaned}/` })
      const summaries = buildAlbumSummariesFromObjects(objects)
      return summaries.find((album) => album.id === cleaned) ?? null
    }),
  )

  const albums = applyAlbumCoverOverrides(
    listed.filter((album): album is GalleryAlbumSummary => Boolean(album)),
    resolvedMeta,
  )

  return { albums, meta: resolvedMeta }
}

export async function getGalleryAlbum(
  albumId: string,
): Promise<GalleryAlbum | null> {
  const cleaned = decodeURIComponent(albumId).replace(/^\/+|\/+$/g, '')
  if (!cleaned) return null

  const meta = await readHavenMeta()

  if (cleaned === '_ungrouped') {
    const albums = await listGalleryAlbums()
    const album = albums.find((entry) => entry.id === '_ungrouped') ?? null
    if (!album) return null
    return applyAlbumCoverOverrides([album], meta)[0] ?? null
  }

  const { objects } = await listAllObjects({ prefix: `${cleaned}/` })
  const albums = buildAlbumsFromObjects(objects)
  const album = albums.find((entry) => entry.id === cleaned) ?? null
  if (!album) return null
  return applyAlbumCoverOverrides([album], meta)[0] ?? null
}

export function toAlbumSummary(album: GalleryAlbum): GalleryAlbumSummary {
  return {
    id: album.id,
    title: album.title,
    description: album.description,
    date: album.date,
    location: album.location,
    tags: album.tags,
    cover: album.cover,
    photoCount: album.photoCount,
    videoCount: album.videoCount,
    mediaCount: album.mediaCount,
  }
}

export type PrefixCover = {
  coverKey: string
  coverUrl: string
  /** `meta` = albumThumbnails override; `object` = first image under the prefix. */
  source: 'meta' | 'object'
}

const PREFIX_COVER_BATCH = 8
/** One ListObjects page is enough for admin folder thumbs. */
const PREFIX_COVER_SAMPLE_KEYS = 100

/**
 * Find the first image under a folder prefix (lexicographic R2 key order).
 * Skips videos and haven meta; returns null for empty / video-only folders.
 */
async function findRepresentativeImageKey(
  folderPrefix: string,
): Promise<string | null> {
  const prefix = folderPrefix.replace(/^\/+/, '')
  if (!prefix) return null

  const page = await listObjects({
    prefix,
    maxKeys: PREFIX_COVER_SAMPLE_KEYS,
  })

  for (const object of page.objects) {
    if (!object.key || object.key.endsWith('/')) continue
    if (isHavenMetaKey(object.key)) continue
    if (mediaTypeForKey(object.key) === 'image') return object.key
  }
  return null
}

/**
 * Resolve cover images for CommonPrefixes in an admin listing.
 * Prefers meta.albumThumbnails[albumId]; otherwise first image under the prefix.
 * Batches R2 lookups to avoid stampedes when many folders are listed.
 */
export async function resolvePrefixCovers(
  prefixes: string[],
  meta?: HavenMeta,
): Promise<Record<string, PrefixCover | null>> {
  if (prefixes.length === 0) return {}

  const resolvedMeta = meta ?? (await readHavenMeta())
  const publicUrlBase = getR2ConfigStatus().publicUrlBase
  const out: Record<string, PrefixCover | null> = {}

  for (let i = 0; i < prefixes.length; i += PREFIX_COVER_BATCH) {
    const batch = prefixes.slice(i, i + PREFIX_COVER_BATCH)
    await Promise.all(
      batch.map(async (folderPrefix) => {
        const albumId = albumIdFromFolderPrefix(folderPrefix)
        const metaKey = resolvedMeta.albumThumbnails[albumId]
        if (metaKey) {
          out[folderPrefix] = {
            coverKey: metaKey,
            coverUrl: mediaUrlForKey(metaKey, publicUrlBase),
            source: 'meta',
          }
          return
        }

        try {
          const coverKey = await findRepresentativeImageKey(folderPrefix)
          out[folderPrefix] = coverKey
            ? {
                coverKey,
                coverUrl: mediaUrlForKey(coverKey, publicUrlBase),
                source: 'object',
              }
            : null
        } catch {
          out[folderPrefix] = null
        }
      }),
    )
  }

  return out
}
