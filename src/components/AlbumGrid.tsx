import type { AlbumSummary } from '../lib/galleryApi'
import { formatAlbumDate } from '../data/albums'

interface AlbumGridProps {
  albums: AlbumSummary[]
  onOpen: (id: string) => void
  emptyMessage?: string
}

export function AlbumGrid({
  albums,
  onOpen,
  emptyMessage = 'No albums match your search. Try another title, tag, location, or date.',
}: AlbumGridProps) {
  if (albums.length === 0) {
    return (
      <div className="album-grid album-grid--empty">
        <p>{emptyMessage}</p>
      </div>
    )
  }

  return (
    <ul className="album-grid" role="list">
      {albums.map((album, index) => {
        const photos = album.photoCount
        const videos = album.videoCount
        const metaBits = [album.location, formatAlbumDate(album.date)].filter(
          Boolean,
        )

        return (
          <li key={album.id} style={{ animationDelay: `${Math.min(index, 12) * 55}ms` }}>
            <button
              type="button"
              className="album-tile"
              onClick={() => onOpen(album.id)}
              aria-label={`Open album ${album.title}`}
            >
              <div className="album-tile__frame">
                {album.cover ? (
                  <img
                    className="album-tile__image"
                    src={album.cover}
                    alt=""
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <div className="album-tile__placeholder" aria-hidden="true" />
                )}
                <div className="album-tile__veil" aria-hidden="true" />
                <div className="album-tile__counts">
                  <span>
                    {photos} photo{photos === 1 ? '' : 's'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {videos} video{videos === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
              <div className="album-tile__meta">
                <h2 className="album-tile__title">{album.title}</h2>
                {metaBits.length > 0 ? (
                  <p className="album-tile__sub">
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
                ) : (
                  <p className="album-tile__sub">{album.mediaCount} items</p>
                )}
              </div>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
