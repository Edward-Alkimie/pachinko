/**
 * Board sounds, synthesized with the Web Audio API (no audio files): a koto-like pluck per landing,
 * pitched by pocket on a Japanese in-sen scale, a short fanfare when the round ends, and a random Japanese tune
 * (./tunes.ts: koto, flute, festival bell and taiko) of about 8–12 s at 大当たり CHANCE!.
 *
 * Browsers only allow audio after a user gesture, so the AudioContext is created (or resumed) on the
 * first pointer press anywhere on the page (`installAudioUnlock`). Without Web Audio (old browsers,
 * tests) every call is a no-op. The mute choice is remembered per browser.
 */
import type { Tier } from './payTable'
import { noteHz, tuneSeconds, type Instrument, type Tune } from './tunes'

const STORAGE_KEY = 'pachinko.sound.muted'
/** In-sen scale on D: D Eb G A C, two octaves. */
const SCALE_HZ = [293.66, 311.13, 392.0, 440.0, 523.25, 587.33, 622.25, 783.99, 880.0, 1046.5]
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
  if (value) stopTune()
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
  const gain = LOUDNESS[tier] * (tunePlaying(ctx) ? PLUCK_UNDER_TUNE : 1)
  pluck(ctx, pocketFrequency(pocket, tier), ctx.currentTime, gain, tier === 'large' ? 1.2 : 0.6)
}

/** Rising arpeggio when every ball is down; brighter when the round hit a jackpot pocket. */
export function playFanfare(hitJackpot: boolean) {
  const ctx = liveContext()
  if (!ctx) return
  const notes = hitJackpot ? [0, 2, 3, 5, 7, 9] : [0, 2, 3, 5]
  notes.forEach((step, i) => pluck(ctx, SCALE_HZ[step], ctx.currentTime + i * 0.11, 0.09, 0.9))
}

/** The tune playing now (its own output, so muting or a new tune can cut it off). */
let tuneBus: GainNode | null = null
/** When the playing tune ends (AudioContext time). */
let tuneEndsAt = 0
/** Landing plucks play at this share of their loudness while a CHANCE tune plays, so the tune stands out. */
export const PLUCK_UNDER_TUNE = 0.25

/** True while a CHANCE tune is playing. */
function tunePlaying(ctx: AudioContext): boolean {
  return tuneBus !== null && ctx.currentTime < tuneEndsAt
}

/** Stops the CHANCE tune, if one is playing. */
export function stopTune() {
  if (!tuneBus || !context) return
  const bus = tuneBus
  tuneBus = null
  tuneEndsAt = 0
  bus.gain.setTargetAtTime(0.0001, context.currentTime, 0.05)
  setTimeout(() => bus.disconnect(), 400)
}

/** A koto string: bright saw + triangle through a closing low-pass, a small pitch dip at the pluck (oshide). */
function koto(ctx: AudioContext, out: AudioNode, freq: number, when: number, gain: number, seconds: number) {
  const ring = Math.max(0.6, Math.min(2.2, seconds * 1.6))
  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, when)
  env.gain.exponentialRampToValueAtTime(gain, when + 0.005)
  env.gain.exponentialRampToValueAtTime(0.0001, when + ring)
  const tone = ctx.createBiquadFilter()
  tone.type = 'lowpass'
  tone.frequency.setValueAtTime(Math.min(9000, freq * 8), when)
  tone.frequency.exponentialRampToValueAtTime(Math.max(300, freq * 1.5), when + ring * 0.6)
  tone.connect(env).connect(out)
  for (const [type, level] of [['sawtooth', 0.35], ['triangle', 1]] as const) {
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(freq * 1.012, when)
    osc.frequency.exponentialRampToValueAtTime(freq, when + 0.05)
    const g = ctx.createGain()
    g.gain.setValueAtTime(level, when)
    osc.connect(g).connect(tone)
    osc.start(when)
    osc.stop(when + ring + 0.05)
  }
}

let breathNoise: AudioBuffer | null = null

function noise(ctx: AudioContext): AudioBuffer {
  if (!breathNoise || breathNoise.sampleRate !== ctx.sampleRate) {
    const length = Math.floor(ctx.sampleRate * 1.5)
    breathNoise = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = breathNoise.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
  }
  return breathNoise
}

/** A bamboo flute note: soft sine + a little 2nd harmonic, slow attack, vibrato that comes in late, breath. */
function fue(ctx: AudioContext, out: AudioNode, freq: number, when: number, gain: number, seconds: number) {
  const hold = Math.max(0.15, seconds * 0.95)
  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, when)
  env.gain.exponentialRampToValueAtTime(gain, when + 0.07)
  env.gain.setValueAtTime(gain, when + hold - 0.06)
  env.gain.exponentialRampToValueAtTime(0.0001, when + hold + 0.12)
  env.connect(out)
  const vibrato = ctx.createOscillator()
  vibrato.frequency.setValueAtTime(5.5, when)
  const depth = ctx.createGain()
  depth.gain.setValueAtTime(0, when)
  depth.gain.linearRampToValueAtTime(freq * 0.008, when + Math.min(0.5, hold))
  vibrato.connect(depth)
  for (const [ratio, level] of [[1, 1], [2, 0.18]] as const) {
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq * ratio, when)
    depth.connect(osc.frequency)
    const g = ctx.createGain()
    g.gain.setValueAtTime(level, when)
    osc.connect(g).connect(env)
    osc.start(when)
    osc.stop(when + hold + 0.2)
  }
  vibrato.start(when)
  vibrato.stop(when + hold + 0.2)
  const breath = ctx.createBufferSource()
  breath.buffer = noise(ctx)
  const band = ctx.createBiquadFilter()
  band.type = 'bandpass'
  band.frequency.setValueAtTime(freq * 2, when)
  band.Q.setValueAtTime(2, when)
  const air = ctx.createGain()
  air.gain.setValueAtTime(0.25, when)
  breath.connect(band).connect(air).connect(env)
  breath.start(when)
  breath.stop(when + Math.min(1.4, hold + 0.2))
}

/** A small festival bell (kane): two bright inharmonic partials, short ring. */
function kane(ctx: AudioContext, out: AudioNode, freq: number, when: number, gain: number) {
  for (const [ratio, level, ring] of [[1, 1, 0.5], [2.76, 0.5, 0.25]] as const) {
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq * ratio, when)
    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, when)
    env.gain.exponentialRampToValueAtTime(gain * level, when + 0.003)
    env.gain.exponentialRampToValueAtTime(0.0001, when + ring)
    osc.connect(env).connect(out)
    osc.start(when)
    osc.stop(when + ring + 0.05)
  }
}

/** A taiko hit: don = a deep drum (falling sine + thump), ka = a dry rim click. */
function taiko(ctx: AudioContext, out: AudioNode, kind: 'don' | 'ka', when: number, gain: number) {
  if (kind === 'don') {
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(110, when)
    osc.frequency.exponentialRampToValueAtTime(52, when + 0.25)
    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, when)
    env.gain.exponentialRampToValueAtTime(gain, when + 0.004)
    env.gain.exponentialRampToValueAtTime(0.0001, when + 0.6)
    osc.connect(env).connect(out)
    osc.start(when)
    osc.stop(when + 0.65)
  }
  const hit = ctx.createBufferSource()
  hit.buffer = noise(ctx)
  const filter = ctx.createBiquadFilter()
  filter.type = kind === 'don' ? 'lowpass' : 'bandpass'
  filter.frequency.setValueAtTime(kind === 'don' ? 600 : 2500, when)
  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, when)
  env.gain.exponentialRampToValueAtTime(kind === 'don' ? gain * 0.5 : gain * 0.35, when + 0.002)
  env.gain.exponentialRampToValueAtTime(0.0001, when + (kind === 'don' ? 0.12 : 0.05))
  hit.connect(filter).connect(env).connect(out)
  hit.start(when)
  hit.stop(when + 0.15)
}

const INSTRUMENT_GAIN: Readonly<Record<Instrument, number>> = { koto: 0.11, fue: 0.08, kane: 0.05 }
const TAIKO_GAIN = 0.35

/** Plays a 大当たり CHANCE! tune (./tunes.ts) once; a tune already playing is cut off first. */
export function playChanceTune(tune: Tune) {
  const ctx = liveContext()
  if (!ctx) return
  stopTune()
  const bus = ctx.createGain()
  bus.gain.setValueAtTime(1, ctx.currentTime)
  bus.connect(ctx.destination)
  tuneBus = bus
  tuneEndsAt = ctx.currentTime + tuneSeconds(tune)
  const start = ctx.currentTime + 0.03
  for (const part of tune.parts) {
    let beat = 0
    for (const [name, beats] of part.notes) {
      if (name !== '-') {
        const when = start + beat * tune.beat
        const freq = noteHz(name)
        const gain = INSTRUMENT_GAIN[part.instrument] * part.level
        if (part.instrument === 'koto') koto(ctx, bus, freq, when, gain, beats * tune.beat)
        else if (part.instrument === 'fue') fue(ctx, bus, freq, when, gain, beats * tune.beat)
        else kane(ctx, bus, freq, when, gain)
      }
      beat += beats
    }
  }
  for (const [beat, kind] of tune.taiko) taiko(ctx, bus, kind, start + beat * tune.beat, TAIKO_GAIN)
}
