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

  return (
    <section className="album-detail" aria-label={`${album.title} album`}>
      <button type="button" className="album-detail__back" onClick={onBack}>
        <span aria-hidden="true">←</span> All albums
      </button>

      <header className="album-detail__header">
        <div className="album-detail__hero">
          {album.cover ? (
            <img src={album.cover} alt="" className="album-detail__hero-img" />
          ) : (
            <div className="album-detail__hero-placeholder" aria-hidden="true" />
          )}
          <div className="album-detail__hero-veil" aria-hidden="true" />
        </div>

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

          <dl className="album-detail__stats">
            <div>
              <dt>Photos</dt>
              <dd>{photos}</dd>
            </div>
            <div>
              <dt>Videos</dt>
              <dd>{videos}</dd>
            </div>
            <div>
              <dt>Items</dt>
              <dd>{album.media.length}</dd>
            </div>
          </dl>

          {album.tags.length > 0 ? (
            <ul className="album-detail__tags" aria-label="Tags">
              {album.tags.map((tag) => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </header>

      <div className="album-detail__gallery">
        <h2 className="album-detail__gallery-title">Media</h2>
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
