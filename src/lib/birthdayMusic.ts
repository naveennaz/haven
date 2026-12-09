/**
 * Synthesized Happy Birthday melody via Web Audio API.
 * The tune is public domain; oscillators avoid embedding a copyrighted recording.
 */

type Note = {
  /** Frequency in Hz, or null for a rest */
  freq: number | null
  /** Duration in beats (quarter note = 1) */
  beats: number
}

/** C4–C5 range, gentle mid register */
const C4 = 261.63
const D4 = 293.66
const E4 = 329.63
const F4 = 349.23
const G4 = 392.0
const A4 = 440.0
const Bb4 = 466.16
const C5 = 523.25

/** Standard Happy Birthday phrase in C major */
const MELODY: Note[] = [
  { freq: C4, beats: 0.75 },
  { freq: C4, beats: 0.25 },
  { freq: D4, beats: 1 },
  { freq: C4, beats: 1 },
  { freq: F4, beats: 1 },
  { freq: E4, beats: 2 },

  { freq: C4, beats: 0.75 },
  { freq: C4, beats: 0.25 },
  { freq: D4, beats: 1 },
  { freq: C4, beats: 1 },
  { freq: G4, beats: 1 },
  { freq: F4, beats: 2 },

  { freq: C4, beats: 0.75 },
  { freq: C4, beats: 0.25 },
  { freq: C5, beats: 1 },
  { freq: A4, beats: 1 },
  { freq: F4, beats: 1 },
  { freq: E4, beats: 1 },
  { freq: D4, beats: 2 },

  { freq: Bb4, beats: 0.75 },
  { freq: Bb4, beats: 0.25 },
  { freq: A4, beats: 1 },
  { freq: F4, beats: 1 },
  { freq: G4, beats: 1 },
  { freq: F4, beats: 2 },

  { freq: null, beats: 1.5 },
]

const BPM = 100
const BEAT = 60 / BPM
const MASTER_GAIN = 0.085
const NOTE_PEAK = 0.55

export type BirthdayMusicHandle = {
  /** Resume AudioContext and begin (or continue) looping the melody */
  start: () => Promise<boolean>
  /** Soft fade then hard silence — no loop restart */
  stop: (fadeMs?: number) => void
  setMuted: (muted: boolean) => void
  isMuted: () => boolean
  isPlaying: () => boolean
  dispose: () => void
}

function createContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext
  if (!Ctx) return null
  return new Ctx()
}

/**
 * Create a looping Happy Birthday synthesizer.
 * Uses triangle + soft sine, short ADSR — no harsh square waves.
 */
export function createBirthdayMusic(): BirthdayMusicHandle {
  let ctx: AudioContext | null = null
  let master: GainNode | null = null
  let muted = false
  let playing = false
  let disposed = false
  /** Bumped on every stop/dispose so in-flight start() / loop timers cannot restart. */
  let epoch = 0
  let loopTimer: number | null = null
  let fadeTimer: number | null = null
  let activeOscillators: OscillatorNode[] = []

  const ensureGraph = () => {
    if (disposed) return null
    if (!ctx) {
      ctx = createContext()
      if (!ctx) return null
      master = ctx.createGain()
      master.gain.value = muted ? 0 : MASTER_GAIN
      master.connect(ctx.destination)
    }
    return ctx
  }

  const clearLoopTimer = () => {
    if (loopTimer !== null) {
      window.clearTimeout(loopTimer)
      loopTimer = null
    }
  }

  const clearFadeTimer = () => {
    if (fadeTimer !== null) {
      window.clearTimeout(fadeTimer)
      fadeTimer = null
    }
  }

  /**
   * Oscillators already have a scheduled stop(when); calling stop() again throws.
   * Disconnecting them from the graph is the reliable hard mute.
   */
  const killOscillators = () => {
    for (const osc of activeOscillators) {
      try {
        osc.onended = null
      } catch {
        /* noop */
      }
      try {
        osc.disconnect()
      } catch {
        /* noop */
      }
      try {
        osc.stop()
      } catch {
        /* already stopped or stop(when) already set */
      }
    }
    activeOscillators = []
  }

  const hardSilence = () => {
    clearLoopTimer()
    clearFadeTimer()
    if (ctx && master) {
      try {
        const now = ctx.currentTime
        master.gain.cancelScheduledValues(now)
        master.gain.setValueAtTime(0, now)
      } catch {
        /* noop */
      }
    }
    killOscillators()
  }

  const suspendContext = () => {
    if (!ctx || ctx.state === 'closed') return
    void ctx.suspend().catch(() => undefined)
  }

  const scheduleMelody = (startAt: number): number => {
    if (!ctx || !master) return startAt

    let t = startAt
    for (const note of MELODY) {
      const dur = note.beats * BEAT
      if (note.freq != null) {
        const osc = ctx.createOscillator()
        const env = ctx.createGain()
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(note.freq, t)

        // Soft sine layer an octave down for warmth
        const sub = ctx.createOscillator()
        const subEnv = ctx.createGain()
        sub.type = 'sine'
        sub.frequency.setValueAtTime(note.freq * 0.5, t)

        const attack = Math.min(0.04, dur * 0.12)
        const release = Math.min(0.12, dur * 0.35)
        const peakAt = t + attack
        const releaseAt = Math.max(peakAt, t + dur - release)

        env.gain.setValueAtTime(0.0001, t)
        env.gain.exponentialRampToValueAtTime(NOTE_PEAK, peakAt)
        env.gain.setValueAtTime(NOTE_PEAK * 0.85, releaseAt)
        env.gain.exponentialRampToValueAtTime(0.0001, t + dur)

        subEnv.gain.setValueAtTime(0.0001, t)
        subEnv.gain.exponentialRampToValueAtTime(NOTE_PEAK * 0.22, peakAt)
        subEnv.gain.setValueAtTime(NOTE_PEAK * 0.16, releaseAt)
        subEnv.gain.exponentialRampToValueAtTime(0.0001, t + dur)

        osc.connect(env)
        env.connect(master)
        sub.connect(subEnv)
        subEnv.connect(master)

        osc.start(t)
        osc.stop(t + dur + 0.02)
        sub.start(t)
        sub.stop(t + dur + 0.02)

        activeOscillators.push(osc, sub)
        osc.onended = () => {
          activeOscillators = activeOscillators.filter((o) => o !== osc && o !== sub)
        }
      }
      t += dur
    }
    return t
  }

  const scheduleLoop = (expectedEpoch: number) => {
    if (!ctx || !master || !playing || disposed || epoch !== expectedEpoch) return
    clearLoopTimer()

    const now = ctx.currentTime
    const endAt = scheduleMelody(now + 0.02)
    const waitMs = Math.max(0, (endAt - now) * 1000 - 40)

    loopTimer = window.setTimeout(() => {
      if (playing && !disposed && epoch === expectedEpoch) {
        scheduleLoop(expectedEpoch)
      }
    }, waitMs)
  }

  const resumeContext = async (audio: AudioContext): Promise<boolean> => {
    try {
      if (audio.state === 'suspended') {
        await audio.resume()
      }
      // Gesture may land while a prior resume() is still pending — nudge once more.
      if (audio.state === 'suspended') {
        await audio.resume()
      }
    } catch {
      return false
    }
    return audio.state === 'running'
  }

  return {
    async start() {
      if (disposed) return false
      const myEpoch = epoch
      const audio = ensureGraph()
      if (!audio || !master) return false

      const running = await resumeContext(audio)

      // stop/dispose may have run while resume() was awaiting
      if (disposed || epoch !== myEpoch) return false
      if (!running || audio.state !== 'running') return false

      if (!playing) {
        playing = true
        const target = muted ? 0 : MASTER_GAIN
        master.gain.cancelScheduledValues(audio.currentTime)
        master.gain.setValueAtTime(master.gain.value, audio.currentTime)
        master.gain.linearRampToValueAtTime(target, audio.currentTime + 0.35)
        scheduleLoop(myEpoch)
      } else if (!muted) {
        // Context was suspended while loop was "playing" — restore audible gain.
        const now = audio.currentTime
        const target = MASTER_GAIN
        if (master.gain.value < target * 0.5) {
          master.gain.cancelScheduledValues(now)
          master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), now)
          master.gain.linearRampToValueAtTime(target, now + 0.2)
        }
      }
      return true
    },

    stop(fadeMs = 600) {
      // Invalidate any in-flight start() and pending loop callbacks first.
      epoch += 1
      playing = false
      clearLoopTimer()

      if (!ctx || !master) {
        clearFadeTimer()
        killOscillators()
        return
      }

      const fade = Math.max(0, Math.min(1000, fadeMs)) / 1000
      const now = ctx.currentTime
      const stopEpoch = epoch

      if (fade <= 0.05) {
        hardSilence()
        suspendContext()
        return
      }

      try {
        master.gain.cancelScheduledValues(now)
        master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), now)
        master.gain.linearRampToValueAtTime(0.0001, now + fade)
      } catch {
        hardSilence()
        suspendContext()
        return
      }

      clearFadeTimer()
      fadeTimer = window.setTimeout(() => {
        if (epoch !== stopEpoch) return
        hardSilence()
        suspendContext()
      }, fade * 1000 + 40)
    },

    setMuted(next) {
      muted = next
      if (!ctx || !master || !playing) return
      const now = ctx.currentTime
      master.gain.cancelScheduledValues(now)
      master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), now)
      master.gain.linearRampToValueAtTime(muted ? 0 : MASTER_GAIN, now + 0.18)
    },

    isMuted: () => muted,
    isPlaying: () => playing,

    dispose() {
      disposed = true
      playing = false
      epoch += 1
      hardSilence()
      if (master) {
        try {
          master.disconnect()
        } catch {
          /* noop */
        }
      }
      master = null
      if (ctx) {
        const toClose = ctx
        ctx = null
        void toClose.close().catch(() => undefined)
      }
    },
  }
}
