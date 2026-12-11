import { getR2ConfigStatus } from './env.ts'
import {
  isHavenMetaKey,
  readHavenMeta,
  type HavenMeta,
} from './meta.ts'
import {
  listAllObjects,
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
    media.sort(sortByDateDesc)
    const photos = media.filter((m) => m.type === 'image')
    const videos = media.filter((m) => m.type === 'video')
    const coverItem = photos[0] ?? media[0]
    const newest = media[0]?.lastModified
    const date = newest ? newest.slice(0, 10) : ''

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

export async function listGalleryAlbums(): Promise<GalleryAlbum[]> {
  const { objects } = await listAllObjects()
  return buildAlbumsFromObjects(objects)
}

/**
 * Prefer meta.albumThumbnails[albumId] as cover when set; otherwise keep
 * the newest-image fallback from buildAlbumsFromObjects.
 */
export function applyAlbumCoverOverrides(
  albums: GalleryAlbum[],
  meta: HavenMeta,
): GalleryAlbum[] {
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
): Promise<{ albums: GalleryAlbum[]; meta: HavenMeta }> {
  const resolvedMeta = meta ?? (await readHavenMeta())
  const featuredIds = resolvedMeta.featuredAlbumIds
  if (featuredIds.length === 0) {
    return { albums: [], meta: resolvedMeta }
  }

  const all = await listGalleryAlbums()
  const byId = new Map(all.map((album) => [album.id, album]))
  const albums = applyAlbumCoverOverrides(
    featuredIds
      .map((id) => byId.get(id))
      .filter((album): album is GalleryAlbum => Boolean(album)),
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
