import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { createBirthdayMusic, type BirthdayMusicHandle } from '../lib/birthdayMusic'
import './BirthdayIntro.css'

const LEGACY_STORAGE_KEY = 'haven-birthday-intro'

/** Clears leftover skip/complete flags so every full page load shows the intro. */
export function clearBirthdayIntroStorage(): void {
  try {
    sessionStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch {
    /* private mode / blocked storage */
  }
}

type Phase = 'candle' | 'cut' | 'reveal' | 'exit'

interface BirthdayIntroProps {
  onComplete: () => void
  onSkip?: () => void
  /** Optional: parent can hard-stop music when clearing the intro. */
  onStopMusicReady?: (stop: (fadeMs?: number) => void) => void
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export function BirthdayIntro({
  onComplete,
  onSkip,
  onStopMusicReady,
}: BirthdayIntroProps) {
  const titleId = useId()
  const [phase, setPhase] = useState<Phase>('candle')
  const [reduced] = useState(prefersReducedMotion)
  const [muted, setMuted] = useState(false)
  const exitTimer = useRef<number | null>(null)
  const musicRef = useRef<BirthdayMusicHandle | null>(null)
  const musicStartedRef = useRef(false)
  const stoppingRef = useRef(false)
  const completeRef = useRef(onComplete)
  const skipRef = useRef(onSkip)
  const stopReadyRef = useRef(onStopMusicReady)
  completeRef.current = onComplete
  skipRef.current = onSkip
  stopReadyRef.current = onStopMusicReady

  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const music = createBirthdayMusic()
    musicRef.current = music
    stoppingRef.current = false

    stopReadyRef.current?.((fadeMs = 0) => {
      stoppingRef.current = true
      musicStartedRef.current = true
      musicRef.current?.stop(fadeMs)
    })

    void music.start().then((ok) => {
      if (ok && !stoppingRef.current) musicStartedRef.current = true
    })

    return () => {
      document.body.style.overflow = previousOverflow
      if (exitTimer.current !== null) {
        window.clearTimeout(exitTimer.current)
        exitTimer.current = null
      }
      stoppingRef.current = true
      musicStartedRef.current = true
      // Immediate hard stop on unmount — no fade that can race the gallery.
      music.stop(0)
      music.dispose()
      musicRef.current = null
    }
  }, [])

  const ensureMusic = () => {
    if (stoppingRef.current) return
    const music = musicRef.current
    if (!music || musicStartedRef.current) return
    void music.start().then((ok) => {
      if (ok && !stoppingRef.current) musicStartedRef.current = true
    })
  }

  /** Fade then hard silence; blocks ensureMusic / late start from restarting. */
  const hardStopMusic = (fadeMs = 500) => {
    stoppingRef.current = true
    musicStartedRef.current = true
    musicRef.current?.stop(fadeMs)
  }

  const finish = () => {
    hardStopMusic(400)
    completeRef.current()
  }

  const beginExit = () => {
    hardStopMusic(500)
    setPhase('exit')
    const delay = reduced ? 120 : 700
    exitTimer.current = window.setTimeout(finish, delay)
  }

  const handleSkip = () => {
    if (exitTimer.current !== null) {
      window.clearTimeout(exitTimer.current)
      exitTimer.current = null
    }
    hardStopMusic(350)
    if (skipRef.current) {
      skipRef.current()
    } else {
      completeRef.current()
    }
  }

  const handleMuteToggle = () => {
    if (stoppingRef.current) return
    const next = !muted
    setMuted(next)
    musicRef.current?.setMuted(next)
    if (!next) ensureMusic()
  }

  const handleFlame = () => {
    if (phase !== 'candle') return
    ensureMusic()
    setPhase('cut')
  }

  const handleCut = () => {
    if (phase !== 'cut') return
    setPhase('reveal')
    hardStopMusic(600)
    const delay = reduced ? 200 : 1600
    exitTimer.current = window.setTimeout(beginExit, delay)
  }

  const hint =
    phase === 'candle'
      ? 'Blow out the candle — click the flame'
      : phase === 'cut'
        ? 'Cut the cake'
        : phase === 'reveal'
          ? 'A little something for you'
          : 'Opening your albums…'

  return (
    <div
      className={`birthday-intro birthday-intro--${phase}${reduced ? ' birthday-intro--reduced' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className="birthday-intro__glow" aria-hidden="true" />

      <div className="birthday-intro__chrome">
        <button
          type="button"
          className="birthday-intro__mute"
          onClick={handleMuteToggle}
          aria-pressed={muted}
          aria-label={muted ? 'Unmute birthday music' : 'Mute birthday music'}
        >
          <svg
            className="birthday-intro__mute-icon"
            viewBox="0 0 24 24"
            width="18"
            height="18"
            aria-hidden="true"
            focusable="false"
          >
            {muted ? (
              <>
                <path
                  fill="currentColor"
                  d="M4 9v6h3.5L12 19V5L7.5 9H4z"
                />
                <path
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  d="M16 9.5l5 5m0-5l-5 5"
                />
              </>
            ) : (
              <>
                <path
                  fill="currentColor"
                  d="M4 9v6h3.5L12 19V5L7.5 9H4z"
                />
                <path
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  d="M15.5 8.5a4.5 4.5 0 010 7M18 6a8 8 0 010 12"
                />
              </>
            )}
          </svg>
          <span className="birthday-intro__mute-label">
            {muted ? 'Unmute' : 'Mute'}
          </span>
        </button>
        <button
          type="button"
          className="birthday-intro__skip"
          onClick={handleSkip}
        >
          Skip
        </button>
      </div>

      <div className="birthday-intro__stage">
        <p className="birthday-intro__eyebrow">A gift for you</p>
        <h2 id={titleId} className="birthday-intro__title">
          Happy birthday
        </h2>
        <p className="birthday-intro__hint" aria-live="polite">
          {hint}
        </p>

        <div className="birthday-intro__scene">
          <svg
            className="birthday-intro__cake"
            viewBox="0 0 280 260"
            role="img"
            aria-label="Birthday cake"
          >
            <defs>
              <linearGradient id="bi-frosting" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fff6ee" />
                <stop offset="100%" stopColor="#f3d5c0" />
              </linearGradient>
              <linearGradient id="bi-sponge" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#e8b48a" />
                <stop offset="55%" stopColor="#d49262" />
                <stop offset="100%" stopColor="#c47a4a" />
              </linearGradient>
              <linearGradient id="bi-plate" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f7efe6" />
                <stop offset="100%" stopColor="#d9c7b4" />
              </linearGradient>
              <radialGradient id="bi-flame-core" cx="50%" cy="70%" r="50%">
                <stop offset="0%" stopColor="#fff8e7" />
                <stop offset="45%" stopColor="#ffc14d" />
                <stop offset="100%" stopColor="#ff7a2e" />
              </radialGradient>
            </defs>

            <ellipse cx="140" cy="232" rx="108" ry="16" fill="url(#bi-plate)" />
            <ellipse
              cx="140"
              cy="228"
              rx="96"
              ry="10"
              fill="#efe4d8"
              opacity="0.85"
            />

            <g className="birthday-intro__half birthday-intro__half--left">
              <path d="M52 148 h88 v68 H52 z" fill="url(#bi-sponge)" />
              <path d="M52 148 h88 v22 H52 z" fill="url(#bi-frosting)" />
              <path
                d="M52 170 c12 10 28 10 44 0 c14 10 30 10 44 0 v8 c-14 10-30 10-44 0 c-16 10-32 10-44 0 z"
                fill="#c45c5c"
                opacity="0.92"
              />
              <path
                d="M60 148 q10 -18 22 0 q10 -16 22 0 q10 -18 22 0"
                fill="none"
                stroke="#fff8f2"
                strokeWidth="10"
                strokeLinecap="round"
              />
            </g>

            <g className="birthday-intro__half birthday-intro__half--right">
              <path d="M140 148 h88 v68 H140 z" fill="url(#bi-sponge)" />
              <path d="M140 148 h88 v22 H140 z" fill="url(#bi-frosting)" />
              <path
                d="M140 170 c12 10 28 10 44 0 c14 10 30 10 44 0 v8 c-14 10-30 10-44 0 c-16 10-32 10-44 0 z"
                fill="#c45c5c"
                opacity="0.92"
              />
              <path
                d="M152 148 q10 -18 22 0 q10 -16 22 0 q10 -18 22 0"
                fill="none"
                stroke="#fff8f2"
                strokeWidth="10"
                strokeLinecap="round"
              />
            </g>

            <g className="birthday-intro__candle">
              <rect
                x="134"
                y="98"
                width="12"
                height="52"
                rx="3"
                fill="#f4d6a8"
              />
              <path
                d="M134 110 h12 M134 122 h12 M134 134 h12"
                stroke="#e8a070"
                strokeWidth="2"
                opacity="0.55"
              />
              <line
                className="birthday-intro__wick"
                x1="140"
                y1="98"
                x2="140"
                y2="88"
                stroke="#5a4638"
                strokeWidth="2"
                strokeLinecap="round"
              />

              <g className="birthday-intro__flame-group">
                <ellipse
                  className="birthday-intro__flame"
                  cx="140"
                  cy="74"
                  rx="10"
                  ry="16"
                  fill="url(#bi-flame-core)"
                />
                <ellipse
                  className="birthday-intro__flame-inner"
                  cx="140"
                  cy="78"
                  rx="4"
                  ry="8"
                  fill="#fff6d8"
                  opacity="0.9"
                />
                <g className="birthday-intro__smoke">
                  <circle cx="136" cy="70" r="3" />
                  <circle cx="144" cy="64" r="2.5" />
                  <circle cx="140" cy="56" r="2" />
                </g>
              </g>
            </g>

            <g className="birthday-intro__knife">
              <path d="M168 40 L210 118 L204 122 L162 44 Z" fill="#e8eef4" />
              <path d="M162 44 L168 40 L174 52 L168 56 Z" fill="#c9d2dc" />
              <rect
                x="200"
                y="112"
                width="36"
                height="10"
                rx="3"
                transform="rotate(62 200 112)"
                fill="#8b4518"
              />
              <rect
                x="218"
                y="128"
                width="18"
                height="8"
                rx="2"
                transform="rotate(62 218 128)"
                fill="#5c3010"
              />
            </g>
          </svg>

          {phase === 'candle' ? (
            <button
              type="button"
              className="birthday-intro__flame-btn"
              onClick={handleFlame}
              aria-label="Blow out the candle. Click the flame."
            >
              <span className="birthday-intro__flame-pulse" aria-hidden="true" />
            </button>
          ) : null}

          {phase === 'cut' ? (
            <button
              type="button"
              className="birthday-intro__cut-btn"
              onClick={handleCut}
              aria-label="Cut the cake"
            >
              Cut the cake
            </button>
          ) : null}
        </div>

        {phase === 'reveal' || phase === 'exit' ? (
          <div className="birthday-intro__confetti" aria-hidden="true">
            {Array.from({ length: 18 }, (_, i) => (
              <span
                key={i}
                className={`birthday-intro__bit birthday-intro__bit--${i % 6}`}
                style={{ '--i': i } as CSSProperties}
              />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}
