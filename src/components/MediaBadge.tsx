import type { MediaType } from '../types'

interface MediaBadgeProps {
  type: MediaType
  className?: string
}

export function MediaBadge({ type, className = '' }: MediaBadgeProps) {
  const label = type === 'video' ? 'Video' : 'Photo'
  return (
    <span className={`media-badge media-badge--${type} ${className}`.trim()} aria-label={label}>
      {type === 'video' ? (
        <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="currentColor">
          <path d="M8 5.5v13l11-6.5L8 5.5z" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <circle cx="8.5" cy="10.5" r="1.5" fill="currentColor" stroke="none" />
          <path d="M3 16l5-5 4 4 3-3 6 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      <span>{label}</span>
    </span>
  )
}
