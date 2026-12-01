import type { Album, MediaItem } from '../types'

export type AlbumSummary = Omit<Album, 'media'> & {
  photoCount: number
  videoCount: number
  mediaCount: number
}

type AlbumsResponse = {
  albums: AlbumSummary[]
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

export async function fetchAlbumSummaries(): Promise<AlbumSummary[]> {
  const res = await fetch('/api/albums')
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error || `Failed to load albums (${res.status})`)
  }
  const data = (await res.json()) as AlbumsResponse
  return data.albums ?? []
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
