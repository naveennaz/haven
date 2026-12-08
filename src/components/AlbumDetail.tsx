import { useState } from 'react'
import type { Album } from '../types'
import { photoCount, videoCount } from '../types'
import { formatAlbumDate } from '../data/albums'
import { MediaGrid } from './MediaGrid'
import { Lightbox } from './Lightbox'

interface AlbumDetailProps {
  album: Album
  onBack: () => void
}

export function AlbumDetail({ album, onBack }: AlbumDetailProps) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const photos = photoCount(album)
  const videos = videoCount(album)
  const dateLabel = formatAlbumDate(album.date)
  const total = album.media.length

  return (
    <section className="album-detail" aria-label={`${album.title} album`}>
      <nav className="album-detail__nav">
        <button type="button" className="album-detail__back" onClick={onBack}>
          <span aria-hidden="true">←</span> All albums
        </button>
      </nav>

      <header
        className={`album-detail__header${album.cover ? '' : ' album-detail__header--text-only'}`}
      >
        <div className="album-detail__intro">
          {(dateLabel || album.location) && (
            <p className="album-detail__eyebrow">
              {dateLabel ? (
                <time dateTime={album.date}>{dateLabel}</time>
              ) : null}
              {dateLabel && album.location ? (
                <span aria-hidden="true"> · </span>
              ) : null}
              {album.location || null}
            </p>
          )}
          <h1 className="album-detail__title">{album.title}</h1>
          {album.description ? (
            <p className="album-detail__description">{album.description}</p>
          ) : null}

          <p className="album-detail__count" aria-label="Media count">
            <span>{total} {total === 1 ? 'item' : 'items'}</span>
            <span aria-hidden="true">·</span>
            <span>{photos} {photos === 1 ? 'photo' : 'photos'}</span>
            {videos > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{videos} {videos === 1 ? 'video' : 'videos'}</span>
              </>
            ) : null}
          </p>

          {album.tags.length > 0 ? (
            <ul className="album-detail__tags" aria-label="Tags">
              {album.tags.map((tag) => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
          ) : null}
        </div>

        {album.cover ? (
          <div className="album-detail__hero">
            <img src={album.cover} alt="" className="album-detail__hero-img" />
          </div>
        ) : null}
      </header>

      <div className="album-detail__gallery">
        <h2 className="album-detail__gallery-title">Gallery</h2>
        <MediaGrid media={album.media} onOpen={setViewerIndex} />
      </div>

      {viewerIndex !== null ? (
        <Lightbox
          items={album.media}
          index={viewerIndex}
          onClose={() => setViewerIndex(null)}
          onNavigate={setViewerIndex}
        />
      ) : null}
    </section>
  )
}
