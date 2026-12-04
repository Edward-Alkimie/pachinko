import { afterEach, describe, expect, it, vi } from 'vitest'

/** A stand-in AudioContext that records the peak loudness of every landing pluck. */
function fakeAudio() {
  const peaks: number[] = []
  const param = (track = false) => ({
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    setTargetAtTime() {},
    exponentialRampToValueAtTime(v: number) {
      if (track && v > 0.001) peaks.push(v)
    },
  })
  const node = (track = false) => ({ gain: param(track), frequency: param(), Q: param(), connect: (x: unknown) => x, disconnect() {}, start() {}, stop() {}, onended: null, buffer: null, type: '' })
  class Ctx {
    state = 'suspended'
    currentTime = 0
    sampleRate = 8000
    destination = node()
    resume() { this.state = 'running'; return Promise.resolve() }
    createGain() { return node(true) }
    createOscillator() { return node() }
    createBiquadFilter() { return node() }
    createBufferSource() { return node() }
    createBuffer(_c: number, n: number) { return { sampleRate: 8000, getChannelData: () => new Float32Array(n) } }
  }
  return { Ctx, peaks }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('landing plucks under a CHANCE tune', () => {
  it('play quieter while a tune plays, at full loudness otherwise', async () => {
    const { Ctx, peaks } = fakeAudio()
    vi.stubGlobal('AudioContext', Ctx)
    const sound = await import('./sound')
    const { CHANCE_TUNES } = await import('./tunes')
    sound.setMuted(false)
    sound.unlockAudio()

    sound.playLanding(0, 'small')
    const alone = peaks.at(-1)!
    sound.playChanceTune(CHANCE_TUNES[0])
    peaks.length = 0
    sound.playLanding(0, 'small')
    expect(peaks.at(-1)).toBeCloseTo(alone * sound.PLUCK_UNDER_TUNE)

    sound.stopTune()
    sound.playLanding(0, 'small')
    expect(peaks.at(-1)).toBeCloseTo(alone)
  })
})
