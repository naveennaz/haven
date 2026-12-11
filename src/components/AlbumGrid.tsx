import type { CSSProperties } from 'react'
import type { AlbumSummary } from '../lib/galleryApi'
import { formatAlbumDate } from '../data/albums'

interface AlbumGridProps {
  albums: AlbumSummary[]
  onOpen: (id: string) => void
  emptyMessage?: string
}

/** Slight scrapbook tilt per index — keeps covers from reading as a rigid grid. */
const TILTS = [-2.4, 1.8, -1.2, 2.6, -1.9, 1.4, -2.1, 2.2]

export function AlbumGrid({
  albums,
  onOpen,
  emptyMessage = 'No albums match your search. Try another title, tag, location, or date.',
}: AlbumGridProps) {
  if (albums.length === 0) {
    return (
      <div className="scrapbook scrapbook--empty">
        <p>{emptyMessage}</p>
      </div>
    )
  }

  return (
    <div className="scrapbook">
      <ul className="scrapbook__stack" role="list">
        {albums.map((album, index) => {
          const photos = album.photoCount
          const videos = album.videoCount
          const metaBits = [album.location, formatAlbumDate(album.date)].filter(
            Boolean,
          )
          const countLabel = [
            `${photos} photo${photos === 1 ? '' : 's'}`,
            videos > 0 ? `${videos} video${videos === 1 ? '' : 's'}` : null,
          ]
            .filter(Boolean)
            .join(' · ')
          const tilt = TILTS[index % TILTS.length]

          return (
            <li
              key={album.id}
              className="scrapbook__item"
              style={
                {
                  animationDelay: `${Math.min(index, 12) * 70}ms`,
                  '--scrapbook-tilt': `${tilt}deg`,
                } as CSSProperties
              }
            >
              <button
                type="button"
                className="love-note"
                onClick={() => onOpen(album.id)}
                aria-label={`Open album ${album.title}, ${countLabel}`}
              >
                <div className="love-note__frame">
                  {album.cover ? (
                    <img
                      className="love-note__image"
                      src={album.cover}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                    />
                  ) : (
                    <div
                      className="love-note__placeholder"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div className="love-note__body">
                  <h2 className="love-note__title">{album.title}</h2>
                  {metaBits.length > 0 ? (
                    <p className="love-note__sub">
                      {metaBits.map((bit, i) => (
                        <span key={`${album.id}-meta-${i}`}>
                          {i > 0 ? (
                            <span aria-hidden="true"> · </span>
                          ) : null}
                          {album.date && bit === formatAlbumDate(album.date) ? (
                            <time dateTime={album.date}>{bit}</time>
                          ) : (
                            bit
                          )}
                        </span>
                      ))}
                    </p>
                  ) : null}
                  <p className="love-note__counts">{countLabel}</p>
                  <span className="love-note__open">Open album</span>
                </div>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
