import type { Album, MediaItem } from '../types'

export type AlbumSummary = Omit<Album, 'media'> & {
  photoCount: number
  videoCount: number
  mediaCount: number
}

export type GalleryCatalog = {
  albums: AlbumSummary[]
  heroImageKey: string | null
  heroImageUrl: string | null
  featuredAlbumIds: string[]
}

/** Same-origin download URL (Content-Disposition: attachment via /api/download). */
export function downloadUrlForKey(key: string): string {
  const encoded = key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  return `/api/download/${encoded}`
}

export function downloadFilenameForKey(key: string): string {
  const base = key.split('/').pop() || key
  return base.trim() || 'download'
}

type AlbumsResponse = {
  albums: AlbumSummary[]
  heroImageKey?: string | null
  heroImageUrl?: string | null
  featuredAlbumIds?: string[]
  mediaUrlMode?: 'public' | 'proxy'
}

type AlbumResponse = {
  album: Album & {
    photoCount?: number
    videoCount?: number
    mediaCount?: number
  }
  mediaUrlMode?: 'public' | 'proxy'
}

function normalizeMedia(raw: MediaItem[]): MediaItem[] {
  return raw.map((item) => ({
    ...item,
    thumb:
      item.thumb ||
      (item.type === 'image'
        ? item.src
        : ''),
  }))
}

export async function fetchGalleryCatalog(): Promise<GalleryCatalog> {
  const res = await fetch('/api/albums')
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error || `Failed to load albums (${res.status})`)
  }
  const data = (await res.json()) as AlbumsResponse
  return {
    albums: data.albums ?? [],
    heroImageKey:
      typeof data.heroImageKey === 'string' && data.heroImageKey
        ? data.heroImageKey
        : null,
    heroImageUrl:
      typeof data.heroImageUrl === 'string' && data.heroImageUrl
        ? data.heroImageUrl
        : null,
    featuredAlbumIds: Array.isArray(data.featuredAlbumIds)
      ? data.featuredAlbumIds.filter((id): id is string => typeof id === 'string')
      : [],
  }
}

/** @deprecated Prefer fetchGalleryCatalog — kept for callers that only need albums. */
export async function fetchAlbumSummaries(): Promise<AlbumSummary[]> {
  const catalog = await fetchGalleryCatalog()
  return catalog.albums
}

export async function fetchAlbum(id: string): Promise<Album> {
  const path = id
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  const res = await fetch(`/api/albums/${path}`)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error || `Failed to load album (${res.status})`)
  }
  const data = (await res.json()) as AlbumResponse
  const album = data.album
  return {
    id: album.id,
    title: album.title,
    description: album.description || '',
    date: album.date || '',
    location: album.location || '',
    tags: album.tags || [],
    cover: album.cover || '',
    media: normalizeMedia(album.media || []),
  }
}
