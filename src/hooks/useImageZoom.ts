import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react'

const MIN_SCALE = 1
const MAX_SCALE = 4
const STEP = 0.5
const DRAG_THRESHOLD_PX = 6

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 10) / 10))
}

function touchDistance(
  a: { clientX: number; clientY: number },
  b: { clientX: number; clientY: number },
): number {
  const dx = a.clientX - b.clientX
  const dy = a.clientY - b.clientY
  return Math.hypot(dx, dy)
}

/**
 * Image zoom/pan for preview & lightbox.
 * Range 1x–4x; resets when `resetKey` changes.
 */
export function useImageZoom(resetKey: string | number | null | undefined) {
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)

  const scaleRef = useRef(scale)
  const pointerIdRef = useRef<number | null>(null)
  const lastPointRef = useRef({ x: 0, y: 0 })
  const movedRef = useRef(false)
  const pinchStartDistRef = useRef<number | null>(null)
  const pinchStartScaleRef = useRef(1)

  scaleRef.current = scale

  useEffect(() => {
    setScale(1)
    setOffset({ x: 0, y: 0 })
    setDragging(false)
    pointerIdRef.current = null
    pinchStartDistRef.current = null
  }, [resetKey])

  const zoomIn = useCallback(() => {
    setScale((s) => clampScale(s + STEP))
  }, [])

  const zoomOut = useCallback(() => {
    setScale((s) => {
      const next = clampScale(s - STEP)
      if (next <= 1) setOffset({ x: 0, y: 0 })
      return next
    })
  }, [])

  const resetZoom = useCallback(() => {
    setScale(1)
    setOffset({ x: 0, y: 0 })
  }, [])

  const toggleZoom = useCallback(() => {
    setScale((s) => {
      if (s > 1) {
        setOffset({ x: 0, y: 0 })
        return 1
      }
      return 2
    })
  }, [])

  const onPointerDown = useCallback((event: ReactPointerEvent) => {
    if (event.button !== 0) return
    // Let nested controls (buttons/links) work normally.
    if ((event.target as HTMLElement).closest('button, a')) return

    pointerIdRef.current = event.pointerId
    lastPointRef.current = { x: event.clientX, y: event.clientY }
    movedRef.current = false
    event.currentTarget.setPointerCapture?.(event.pointerId)

    if (scaleRef.current > 1) {
      setDragging(true)
    }
  }, [])

  const onPointerMove = useCallback((event: ReactPointerEvent) => {
    if (pointerIdRef.current !== event.pointerId) return
    const dx = event.clientX - lastPointRef.current.x
    const dy = event.clientY - lastPointRef.current.y
    if (
      !movedRef.current &&
      Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX
    ) {
      movedRef.current = true
    }
    lastPointRef.current = { x: event.clientX, y: event.clientY }

    if (scaleRef.current <= 1) return
    setOffset((prev) => ({ x: prev.x + dx, y: prev.y + dy }))
  }, [])

  const endPointer = useCallback(
    (event: ReactPointerEvent) => {
      if (pointerIdRef.current !== event.pointerId) return
      pointerIdRef.current = null
      setDragging(false)
      try {
        event.currentTarget.releasePointerCapture?.(event.pointerId)
      } catch {
        /* already released */
      }
      // Click (no meaningful drag) toggles zoom.
      if (!movedRef.current) {
        toggleZoom()
      }
    },
    [toggleZoom],
  )

  const onTouchStart = useCallback((event: ReactTouchEvent) => {
    if (event.touches.length === 2) {
      const [a, b] = [event.touches[0], event.touches[1]]
      if (!a || !b) return
      pinchStartDistRef.current = touchDistance(a, b)
      pinchStartScaleRef.current = scaleRef.current
      pointerIdRef.current = null
      setDragging(false)
    }
  }, [])

  const onTouchMove = useCallback((event: ReactTouchEvent) => {
    if (event.touches.length !== 2 || pinchStartDistRef.current == null) return
    const [a, b] = [event.touches[0], event.touches[1]]
    if (!a || !b) return
    event.preventDefault()
    const dist = touchDistance(a, b)
    const next = clampScale(
      pinchStartScaleRef.current * (dist / pinchStartDistRef.current),
    )
    setScale(next)
    if (next <= 1) setOffset({ x: 0, y: 0 })
  }, [])

  const onTouchEnd = useCallback((event: ReactTouchEvent) => {
    if (event.touches.length < 2) {
      pinchStartDistRef.current = null
    }
  }, [])

  const isZoomed = scale > 1

  const mediaStyle: CSSProperties = {
    transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
    cursor: isZoomed ? (dragging ? 'grabbing' : 'grab') : 'zoom-in',
    transition: dragging ? 'none' : 'transform 160ms ease',
    transformOrigin: 'center center',
    willChange: 'transform',
  }

  return {
    scale,
    offset,
    isZoomed,
    canZoomIn: scale < MAX_SCALE,
    canZoomOut: scale > MIN_SCALE,
    dragging,
    zoomIn,
    zoomOut,
    resetZoom,
    toggleZoom,
    mediaStyle,
    stageHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endPointer,
      onPointerCancel: endPointer,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
    },
  }
}
