/**
 * Machine sounds, synthesized with the Web Audio API (no audio files): a bell-like pluck per landing,
 * pitched by pocket on a bright major pentatonic scale, sparkles for storm patterns, a low rumble when
 * the storm awakens, and fanfares for the end of a round and the jackpot.
 *
 * Browsers only allow audio after a user gesture, so the AudioContext is created (or resumed) on the
 * first pointer press anywhere on the page (`installAudioUnlock`). Without Web Audio (old browsers,
 * tests) every call is a no-op. The mute choice is remembered per browser.
 */
import type { Tier } from './payTable'

const STORAGE_KEY = 'pachinko.sound.muted'
/** Major pentatonic on A: A B C# E F#, two octaves. */
const SCALE_HZ = [220.0, 246.94, 277.18, 329.63, 369.99, 440.0, 493.88, 554.37, 659.25, 739.99]
/** Voices playing at once; extra notes are skipped so a busy moment never gets harsh. */
const MAX_VOICES = 8
const LOUDNESS: Readonly<Record<Tier, number>> = { small: 0.05, medium: 0.08, large: 0.13 }

let context: AudioContext | null = null
let voices = 0
let muted = readMuted()
const listeners = new Set<() => void>()

function readMuted(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === '1'
  } catch {
    return false // storage blocked (private mode, sandbox): default to sound on
  }
}

/** True when the player turned sound off. */
export function isMuted(): boolean {
  return muted
}

/** Turns sound on or off and remembers the choice (when storage is available). */
export function setMuted(value: boolean) {
  muted = value
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, value ? '1' : '0')
  } catch {
    // Not remembered, but still applies for this page.
  }
  listeners.forEach((listener) => listener())
}

/** For React's useSyncExternalStore: notifies when the mute state changes. */
export function subscribeMuted(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

type AudioContextClass = typeof AudioContext

function audioContextClass(): AudioContextClass | null {
  const w = globalThis as unknown as { AudioContext?: AudioContextClass; webkitAudioContext?: AudioContextClass }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

/** Creates or resumes the AudioContext. Call from a user gesture. */
export function unlockAudio() {
  const Ctor = audioContextClass()
  if (!Ctor) return
  context ??= new Ctor()
  if (context.state === 'suspended') void context.resume()
}

let unlockInstalled = false

/** Unlocks audio on the first pointer press anywhere (the Play / Replay click counts). */
export function installAudioUnlock() {
  if (unlockInstalled || typeof window === 'undefined' || !audioContextClass()) return
  unlockInstalled = true
  window.addEventListener('pointerdown', unlockAudio, { once: true, capture: true })
}

/** The running context, or null when muted, locked or unsupported. */
function liveContext(): AudioContext | null {
  return !muted && context?.state === 'running' ? context : null
}

/** One plucked note: a triangle with a quiet octave overtone, fast attack, exponential decay. */
function pluck(ctx: AudioContext, freq: number, when: number, gain: number, seconds: number) {
  if (voices >= MAX_VOICES) return
  voices++
  const envelope = ctx.createGain()
  envelope.gain.setValueAtTime(0.0001, when)
  envelope.gain.exponentialRampToValueAtTime(gain, when + 0.008)
  envelope.gain.exponentialRampToValueAtTime(0.0001, when + seconds)
  envelope.connect(ctx.destination)

  const body = ctx.createOscillator()
  body.type = 'triangle'
  body.frequency.setValueAtTime(freq, when)
  const overtone = ctx.createOscillator()
  overtone.type = 'sine'
  overtone.frequency.setValueAtTime(freq * 2, when)
  const overtoneGain = ctx.createGain()
  overtoneGain.gain.setValueAtTime(0.35, when)
  overtone.connect(overtoneGain).connect(envelope)
  body.connect(envelope)

  for (const osc of [body, overtone]) {
    osc.start(when)
    osc.stop(when + seconds + 0.05)
  }
  body.onended = () => {
    voices--
    envelope.disconnect()
  }
}

/** Note for a pocket: pockets map onto the scale, jackpot (大) pockets an octave up. */
export function pocketFrequency(pocket: number, tier: Tier): number {
  const base = SCALE_HZ[pocket % SCALE_HZ.length]
  return tier === 'large' ? base * 2 : base
}

/** A chime for a ball landing in `pocket`. */
export function playLanding(pocket: number, tier: Tier) {
  const ctx = liveContext()
  if (!ctx) return
  pluck(ctx, pocketFrequency(pocket, tier), ctx.currentTime, LOUDNESS[tier], tier === 'large' ? 1.2 : 0.6)
}

/** Rising arpeggio when every ball is down; brighter when the round hit a jackpot pocket. */
export function playFanfare(hitJackpot: boolean) {
  const ctx = liveContext()
  if (!ctx) return
  const notes = hitJackpot ? [0, 2, 3, 5, 7, 9] : [0, 2, 3, 5]
  notes.forEach((step, i) => pluck(ctx, SCALE_HZ[step], ctx.currentTime + i * 0.11, 0.09, 0.9))
}

/** Lantern Falls: a landing. A win rings on the pocket's note; an OUT is a soft low tap. */
export function playMarble(pocket: number, won: boolean) {
  const ctx = liveContext()
  if (!ctx) return
  const base = SCALE_HZ[pocket % SCALE_HZ.length]
  if (won) pluck(ctx, base * 2, ctx.currentTime, 0.08, 0.7)
  else pluck(ctx, base / 2, ctx.currentTime, 0.03, 0.25)
}

/** Lantern Falls: a storm pattern (Twin Dragons, Mirror, …): a quick rising sparkle. */
export function playPattern() {
  const ctx = liveContext()
  if (!ctx) return
  ;[5, 7, 9].forEach((step, i) => pluck(ctx, SCALE_HZ[step] * 2, ctx.currentTime + i * 0.06, 0.07, 0.5))
}

/** Lantern Falls: the storm awakens: two seconds of low filtered noise. */
export function playStorm() {
  const ctx = liveContext()
  if (!ctx) return
  const seconds = 2
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  const noise = ctx.createBufferSource()
  noise.buffer = buffer
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(180, ctx.currentTime)
  const envelope = ctx.createGain()
  envelope.gain.setValueAtTime(0.0001, ctx.currentTime)
  envelope.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.15)
  envelope.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + seconds)
  noise.connect(filter).connect(envelope).connect(ctx.destination)
  noise.start()
  noise.stop(ctx.currentTime + seconds)
  noise.onended = () => envelope.disconnect()
}
