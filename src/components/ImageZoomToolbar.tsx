interface ImageZoomToolbarProps {
  scale: number
  canZoomIn: boolean
  canZoomOut: boolean
  onZoomIn: () => void
  onZoomOut: () => void
  onReset: () => void
  className?: string
  buttonClassName?: string
}

export function ImageZoomToolbar({
  scale,
  canZoomIn,
  canZoomOut,
  onZoomIn,
  onZoomOut,
  onReset,
  className = 'image-zoom-toolbar',
  buttonClassName = 'image-zoom-toolbar__btn',
}: ImageZoomToolbarProps) {
  const label = `${scale % 1 === 0 ? scale.toFixed(0) : scale.toFixed(1)}×`

  return (
    <div className={className} role="group" aria-label="Image zoom">
      <button
        type="button"
        className={buttonClassName}
        onClick={onZoomOut}
        disabled={!canZoomOut}
        aria-label="Zoom out"
        title="Zoom out"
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
          <circle cx="11" cy="11" r="7" />
          <path d="M21 21l-4.3-4.3" />
          <path d="M8 11h6" />
        </svg>
      </button>
      <button
        type="button"
        className={buttonClassName}
        onClick={onReset}
        disabled={scale === 1}
        aria-label={`Reset zoom (${label})`}
        title={scale === 1 ? 'Zoom 1×' : `Reset zoom (${label})`}
      >
        <span className="image-zoom-toolbar__label">{label}</span>
      </button>
      <button
        type="button"
        className={buttonClassName}
        onClick={onZoomIn}
        disabled={!canZoomIn}
        aria-label="Zoom in"
        title="Zoom in"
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
          <circle cx="11" cy="11" r="7" />
          <path d="M21 21l-4.3-4.3" />
          <path d="M11 8v6" />
          <path d="M8 11h6" />
        </svg>
      </button>
    </div>
  )
}
