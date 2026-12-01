import type { MediaItem } from '../types'
import { MediaBadge } from './MediaBadge'

interface MediaGridProps {
  media: MediaItem[]
  onOpen: (index: number) => void
}

export function MediaGrid({ media, onOpen }: MediaGridProps) {
  if (media.length === 0) {
    return (
      <div className="media-grid media-grid--empty">
        <p>This album has no photos or videos yet.</p>
      </div>
    )
  }

  return (
    <ul className="media-grid" role="list">
      {media.map((item, index) => {
        const tall = item.height / item.width > 1.15
        const wide = item.width / item.height > 1.45
        const span = tall ? 'media-cell--tall' : wide ? 'media-cell--wide' : ''

        return (
          <li key={item.id} className={`media-cell ${span}`.trim()}>
            <button
              type="button"
              className="media-cell__btn"
              onClick={() => onOpen(index)}
              aria-label={`Open ${item.type}: ${item.alt}`}
            >
              {item.thumb ? (
                <img
                  src={item.thumb}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="media-cell__thumb"
                />
              ) : (
                <div className="media-cell__placeholder" aria-hidden="true" />
              )}
              {item.type === 'video' ? (
                <span className="media-cell__play" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor">
                    <path d="M8 5.5v13l11-6.5L8 5.5z" />
                  </svg>
                </span>
              ) : null}
              <MediaBadge type={item.type} className="media-cell__badge" />
            </button>
          </li>
        )
      })}
    </ul>
  )
}
