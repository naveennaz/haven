export type MediaType = 'image' | 'video'

export interface MediaItem {
  id: string
  type: MediaType
  src: string
  /** Poster / preview for videos; same as src for images */
  thumb: string
  alt: string
  width: number
  height: number
}

export interface Album {
  id: string
  title: string
  description: string
  date: string
  location: string
  tags: string[]
  cover: string
  media: MediaItem[]
}

export function photoCount(album: Album): number {
  return album.media.filter((m) => m.type === 'image').length
}

export function videoCount(album: Album): number {
  return album.media.filter((m) => m.type === 'video').length
}
