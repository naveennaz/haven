import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { MediaItem } from '../types'
import { MediaBadge } from './MediaBadge'

interface LightboxProps {
  items: MediaItem[]
  index: number
  onClose: () => void
  onNavigate: (index: number) => void
}

export function Lightbox({ items, index, onClose, onNavigate }: LightboxProps) {
  const item = items[index]
  const dialogRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialogRef.current?.focus()
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') onNavigate((index + 1) % items.length)
      if (e.key === 'ArrowLeft') onNavigate((index - 1 + items.length) % items.length)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, items.length, onClose, onNavigate])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.load()
    void video.play().catch(() => {
      /* autoplay may be blocked; controls remain */
    })
  }, [item?.id])

  if (!item) return null

  return createPortal(
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={item.alt}
      tabIndex={-1}
      ref={dialogRef}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="lightbox__bar">
        <MediaBadge type={item.type} />
        <p className="lightbox__caption">{item.alt}</p>
        <p className="lightbox__count">
          {index + 1} / {items.length}
        </p>
        <button type="button" className="lightbox__close" onClick={onClose} aria-label="Close viewer">
          ×
        </button>
      </div>

      <button
        type="button"
        className="lightbox__nav lightbox__nav--prev"
        onClick={() => onNavigate((index - 1 + items.length) % items.length)}
        aria-label="Previous media"
      >
        ‹
      </button>

      <div className="lightbox__stage">
        {item.type === 'video' ? (
          <video
            key={item.id}
            ref={videoRef}
            className="lightbox__media"
            src={item.src}
            poster={item.thumb || undefined}
            controls
            playsInline
            preload="metadata"
          >
            Your browser does not support video playback.
          </video>
        ) : (
          <img
            key={item.id}
            className="lightbox__media"
            src={item.src}
            alt={item.alt}
          />
        )}
      </div>

      <button
        type="button"
        className="lightbox__nav lightbox__nav--next"
        onClick={() => onNavigate((index + 1) % items.length)}
        aria-label="Next media"
      >
        ›
      </button>
    </div>,
    document.body,
  )
}
