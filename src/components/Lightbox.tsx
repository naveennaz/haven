import { useEffect, useRef, type TouchEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  downloadFilenameForKey,
  downloadUrlForKey,
} from '../lib/galleryApi'
import { useImageZoom } from '../hooks/useImageZoom'
import type { MediaItem } from '../types'
import { ImageZoomToolbar } from './ImageZoomToolbar'
import { MediaBadge } from './MediaBadge'

interface LightboxProps {
  items: MediaItem[]
  index: number
  onClose: () => void
  onNavigate: (index: number) => void
}

const SWIPE_THRESHOLD_PX = 50

export function Lightbox({ items, index, onClose, onNavigate }: LightboxProps) {
  const item = items[index]
  const dialogRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const zoom = useImageZoom(item?.id)

  const canNavigate = items.length > 1
  const goPrev = () => onNavigate((index - 1 + items.length) % items.length)
  const goNext = () => onNavigate((index + 1) % items.length)
  const isImage = item?.type === 'image'

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialogRef.current?.focus()
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  const {
    isZoomed,
    resetZoom,
    zoomIn,
    zoomOut,
    scale,
    canZoomIn,
    canZoomOut,
    mediaStyle,
    stageHandlers,
  } = zoom

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isZoomed) {
          resetZoom()
          return
        }
        onClose()
      }
      if (isImage && (e.key === '+' || e.key === '=')) zoomIn()
      if (isImage && e.key === '-') zoomOut()
      if (items.length <= 1 || isZoomed) return
      if (e.key === 'ArrowRight') onNavigate((index + 1) % items.length)
      if (e.key === 'ArrowLeft')
        onNavigate((index - 1 + items.length) % items.length)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    index,
    items.length,
    onClose,
    onNavigate,
    isZoomed,
    resetZoom,
    zoomIn,
    zoomOut,
    isImage,
  ])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.load()
    void video.play().catch(() => {
      /* autoplay may be blocked; controls remain */
    })
  }, [item?.id])

  function onStageTouchStart(e: TouchEvent) {
    if (isZoomed || e.touches.length > 1) {
      touchStartRef.current = null
      return
    }
    const target = e.target as HTMLElement
    // Avoid fighting video seek/scrub gestures.
    if (target.closest('video')) {
      touchStartRef.current = null
      return
    }
    const t = e.changedTouches[0]
    if (!t) return
    touchStartRef.current = { x: t.clientX, y: t.clientY }
  }

  function onStageTouchEnd(e: TouchEvent) {
    const start = touchStartRef.current
    touchStartRef.current = null
    if (!start || !canNavigate || isZoomed) return
    const t = e.changedTouches[0]
    if (!t) return
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX) return
    if (Math.abs(dx) <= Math.abs(dy)) return
    if (dx < 0) goNext()
    else goPrev()
  }

  if (!item) return null

  const downloadHref = downloadUrlForKey(item.id)
  const downloadName = downloadFilenameForKey(item.id)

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
        <a
          className="lightbox__download"
          href={downloadHref}
          download={downloadName}
          aria-label={`Download ${item.type}: ${item.alt}`}
          title="Download"
        >
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 3v12" />
            <path d="M7 10l5 5 5-5" />
            <path d="M5 21h14" />
          </svg>
        </a>
        <button
          type="button"
          className="lightbox__close"
          onClick={onClose}
          aria-label="Close viewer"
        >
          ×
        </button>
      </div>

      {canNavigate && (
        <button
          type="button"
          className="lightbox__nav lightbox__nav--prev"
          onClick={goPrev}
          disabled={isZoomed}
          aria-label="Previous media"
        >
          ‹
        </button>
      )}

      <div
        className={[
          'lightbox__stage',
          isImage ? 'lightbox__stage--zoomable' : '',
          isImage && isZoomed ? 'lightbox__stage--zoomed' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onTouchStart={(e) => {
          if (isImage) stageHandlers.onTouchStart(e)
          onStageTouchStart(e)
        }}
        onTouchMove={isImage ? stageHandlers.onTouchMove : undefined}
        onTouchEnd={(e) => {
          if (isImage) stageHandlers.onTouchEnd(e)
          onStageTouchEnd(e)
        }}
        {...(isImage
          ? {
              onPointerDown: stageHandlers.onPointerDown,
              onPointerMove: stageHandlers.onPointerMove,
              onPointerUp: stageHandlers.onPointerUp,
              onPointerCancel: stageHandlers.onPointerCancel,
            }
          : {})}
      >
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
            className="lightbox__media lightbox__media--zoomable"
            src={item.src}
            alt={item.alt}
            style={mediaStyle}
            draggable={false}
          />
        )}
        {isImage ? (
          <ImageZoomToolbar
            scale={scale}
            canZoomIn={canZoomIn}
            canZoomOut={canZoomOut}
            onZoomIn={zoomIn}
            onZoomOut={zoomOut}
            onReset={resetZoom}
            className="lightbox__zoom"
            buttonClassName="lightbox__zoom-btn"
          />
        ) : null}
      </div>

      {canNavigate && (
        <button
          type="button"
          className="lightbox__nav lightbox__nav--next"
          onClick={goNext}
          disabled={isZoomed}
          aria-label="Next media"
        >
          ›
        </button>
      )}

      {canNavigate && (
        <div className="lightbox__mobile-nav">
          <button
            type="button"
            className="lightbox__mobile-nav-btn"
            onClick={goPrev}
            disabled={isZoomed}
            aria-label="Previous media"
          >
            ‹ Prev
          </button>
          <button
            type="button"
            className="lightbox__mobile-nav-btn"
            onClick={goNext}
            disabled={isZoomed}
            aria-label="Next media"
          >
            Next ›
          </button>
        </div>
      )}
    </div>,
    document.body,
  )
}
