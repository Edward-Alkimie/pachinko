/**
 * The 大当たり CHANCE! tunes: short pieces (about 8–15 s) in Japanese scales, one of them played at random
 * when the bells reach CHANCE_RINGS. Display and sound only: nothing here touches the physics or the result.
 *
 * Sakura Sakura (traditional) and Kōjō no Tsuki (Rentarō Taki, 1901) are public domain; the others are
 * original phrases written for this machine in traditional scales (yo, miyako-bushi / in, Ryūkyū).
 */

/** koto: plucked strings; fue: bamboo flute (shinobue / shakuhachi); kane: small festival bell. */
export type Instrument = 'koto' | 'fue' | 'kane'
/** A note name like 'A4' / 'C#5' / 'Bb3', or '-' for a rest, and its length in beats. */
export type Note = readonly [name: string, beats: number]

export interface Part {
  readonly instrument: Instrument
  readonly notes: readonly Note[]
  /** Loudness, 0..1 (scaled in sound.ts). */
  readonly level: number
}

/** A drum hit: the beat it falls on, and don (the big low hit) or ka (a rim click). */
export type Hit = readonly [beat: number, kind: 'don' | 'ka']

export interface Tune {
  readonly title: string
  /** Seconds per beat. */
  readonly beat: number
  readonly parts: readonly Part[]
  readonly taiko: readonly Hit[]
}

const SEMITONE: Readonly<Record<string, number>> = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }

/** Frequency of a note name (A4 = 440 Hz, equal temperament). */
export function noteHz(name: string): number {
  const m = /^([A-G])([#b]?)(\d)$/.exec(name)
  if (!m) throw new Error(`bad note ${name}`)
  const accidental = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0
  const semis = SEMITONE[m[1]] + accidental + (Number(m[3]) - 4) * 12
  return 440 * 2 ** (semis / 12)
}

/** Total beats of a part. */
export function partBeats(part: Part): number {
  return part.notes.reduce((sum, [, beats]) => sum + beats, 0)
}

/** Length of a tune in seconds (its longest part or last drum hit, plus a short ring-out). */
export function tuneSeconds(tune: Tune): number {
  const beats = Math.max(...tune.parts.map(partBeats), ...tune.taiko.map(([b]) => b + 1))
  return beats * tune.beat + 1
}

/** Repeats a drum pattern (beats within one bar) over `bars` bars of `beatsPerBar`. */
function pattern(hits: readonly Hit[], bars: number, beatsPerBar = 4): Hit[] {
  return Array.from({ length: bars }, (_, bar) => hits.map(([b, k]) => [bar * beatsPerBar + b, k] as const)).flat()
}

export const CHANCE_TUNES: readonly Tune[] = [
  {
    // さくらさくら: the whole first verse on koto, a low koto note under each bar.
    title: 'さくらさくら Sakura Sakura',
    beat: 0.4,
    parts: [
      {
        instrument: 'koto',
        level: 1,
        notes: [
          ['A4', 1], ['A4', 1], ['B4', 2], ['A4', 1], ['A4', 1], ['B4', 2],
          ['A4', 1], ['B4', 1], ['C5', 1], ['B4', 1], ['A4', 1], ['B4', 0.5], ['A4', 0.5], ['F4', 2],
          ['E4', 1], ['C4', 1], ['E4', 1], ['F4', 1], ['E4', 1], ['E4', 0.5], ['C4', 0.5], ['B3', 3],
        ],
      },
      {
        instrument: 'koto',
        level: 0.45,
        notes: [['A2', 4], ['E3', 4], ['A2', 4], ['F2', 4], ['E2', 4], ['E2', 4]],
      },
    ],
    taiko: [],
  },
  {
    // 荒城の月: the first two phrases on flute (shakuhachi-like), koto underneath.
    title: '荒城の月 Kōjō no Tsuki',
    beat: 0.36,
    parts: [
      {
        instrument: 'fue',
        level: 0.9,
        notes: [
          ['E4', 1], ['E4', 1], ['A4', 1], ['B4', 1], ['C5', 1], ['B4', 1], ['A4', 2],
          ['F4', 1], ['F4', 1], ['E4', 1], ['D4', 1], ['E4', 4],
          ['E4', 1], ['E4', 1], ['A4', 1], ['B4', 1], ['C5', 1], ['B4', 1], ['A4', 2],
          ['F4', 1], ['D4', 1], ['E4', 2], ['A3', 4],
        ],
      },
      {
        instrument: 'koto',
        level: 0.5,
        notes: [
          ['A2', 2], ['E3', 2], ['A2', 2], ['C3', 2], ['D3', 2], ['A2', 2], ['E3', 4],
          ['A2', 2], ['E3', 2], ['A2', 2], ['C3', 2], ['D3', 2], ['E3', 2], ['A2', 4],
        ],
      },
    ],
    taiko: [[0, 'don'], [16, 'don'], [28, 'don']],
  },
  {
    // 祭囃子 (original): a festival phrase on shinobue in the yo scale, kane bell and don-don-doko taiko.
    title: '祭囃子 Matsuri',
    beat: 0.24,
    parts: [
      {
        instrument: 'fue',
        level: 0.8,
        notes: [
          ['A5', 0.5], ['B5', 0.5], ['A5', 1], ['G5', 1], ['E5', 1], ['D5', 1], ['E5', 1], ['G5', 2],
          ['A5', 0.5], ['B5', 0.5], ['D6', 1], ['B5', 1], ['A5', 1], ['G5', 1], ['E5', 1], ['D5', 2],
          ['E5', 1], ['G5', 1], ['A5', 1], ['B5', 1], ['D6', 1], ['B5', 1], ['A5', 2],
          ['G5', 1], ['A5', 0.5], ['G5', 0.5], ['E5', 1], ['G5', 1], ['D5', 4],
        ],
      },
      {
        instrument: 'kane',
        level: 0.5,
        notes: Array.from({ length: 16 }, () => [['D6', 1], ['-', 1]] as const).flat(),
      },
    ],
    taiko: [...pattern([[0, 'don'], [1, 'don'], [2, 'don'], [2.5, 'don'], [3, 'ka']], 8), [32, 'don']],
  },
  {
    // 琴の雨 (original): falling koto figures in the miyako-bushi scale (E F A B C), like rain on a roof.
    title: '琴の雨 Koto Rain',
    beat: 0.34,
    parts: [
      {
        instrument: 'koto',
        level: 0.9,
        notes: [
          ['E6', 0.5], ['C6', 0.5], ['B5', 0.5], ['A5', 0.5], ['F5', 0.5], ['E5', 0.5], ['C5', 1],
          ['B5', 0.5], ['A5', 0.5], ['F5', 0.5], ['E5', 0.5], ['C5', 0.5], ['B4', 0.5], ['A4', 1],
          ['C6', 0.5], ['B5', 0.5], ['A5', 0.5], ['F5', 0.5], ['E5', 0.5], ['C5', 0.5], ['B4', 1],
          ['A4', 0.5], ['B4', 0.5], ['C5', 0.5], ['E5', 0.5], ['F5', 1], ['E5', 1],
          ['F5', 0.5], ['E5', 0.5], ['C5', 0.5], ['B4', 0.5], ['A4', 0.5], ['F4', 0.5], ['E4', 3],
        ],
      },
      {
        instrument: 'koto',
        level: 0.45,
        notes: [['A2', 4], ['F2', 4], ['A2', 4], ['E2', 4], ['E2', 4]],
      },
    ],
    taiko: [],
  },
  {
    // 子守唄 (original): a slow lullaby on shakuhachi in the in scale, a quiet koto underneath.
    title: '子守唄 Komoriuta',
    beat: 0.5,
    parts: [
      {
        instrument: 'fue',
        level: 0.85,
        notes: [
          ['A4', 1], ['B4', 1], ['C5', 2], ['B4', 1], ['A4', 1], ['F4', 2],
          ['E4', 1], ['F4', 1], ['A4', 1.5], ['B4', 0.5], ['A4', 4],
          ['C5', 1], ['B4', 1], ['A4', 1], ['F4', 1], ['E4', 4],
        ],
      },
      {
        instrument: 'koto',
        level: 0.4,
        notes: [['A2', 2], ['E3', 2], ['F2', 2], ['C3', 2], ['A2', 2], ['E3', 2], ['A2', 4], ['F2', 2], ['A2', 2], ['E2', 4]],
      },
    ],
    taiko: [],
  },
  {
    // 太鼓の舞 (original): a taiko dance, the koto answering the drums in the yo scale.
    title: '太鼓の舞 Taiko Dance',
    beat: 0.26,
    parts: [
      {
        instrument: 'koto',
        level: 0.9,
        notes: [
          ['-', 4], ['D5', 1], ['E5', 1], ['G5', 2],
          ['-', 4], ['A5', 1], ['G5', 1], ['E5', 2],
          ['-', 4], ['D5', 1], ['E5', 1], ['G5', 1], ['A5', 1],
          ['B5', 1], ['A5', 1], ['G5', 1], ['E5', 1], ['D5', 4],
          ['G5', 0.5], ['A5', 0.5], ['B5', 1], ['D6', 2], ['D5', 4],
        ],
      },
    ],
    taiko: [
      ...pattern([[0, 'don'], [1, 'ka'], [1.5, 'don'], [2, 'don'], [3, 'ka']], 8),
      [32, 'don'], [33, 'don'], [34, 'don'], [36, 'don'],
    ],
  },
  {
    // 雪の夜 (original): snow falling at night; slow flute in the in scale over low koto.
    title: '雪の夜 Yuki no Yoru',
    beat: 0.45,
    parts: [
      {
        instrument: 'fue',
        level: 0.85,
        notes: [
          ['E5', 2], ['F5', 1], ['E5', 1], ['C5', 2], ['B4', 2],
          ['A4', 1], ['B4', 1], ['C5', 1], ['E5', 1], ['B4', 4],
          ['A4', 1], ['F4', 1], ['E4', 2], ['F4', 1], ['A4', 1], ['A4', 2],
        ],
      },
      { instrument: 'koto', level: 0.4, notes: [['A2', 4], ['F2', 4], ['E2', 4], ['A2', 4], ['F2', 4], ['A2', 4]] },
    ],
    taiko: [],
  },
  {
    // 琉球の風 (original): bright, sanshin-like koto in the Ryūkyū (Okinawan) scale C E F G B, light drum.
    title: '琉球の風 Ryūkyū no Kaze',
    beat: 0.25,
    parts: [
      {
        instrument: 'koto',
        level: 0.9,
        notes: [
          ['C5', 0.5], ['E5', 0.5], ['F5', 1], ['G5', 1], ['B5', 1], ['C6', 2], ['B5', 1], ['G5', 1],
          ['F5', 1], ['G5', 1], ['E5', 1], ['C5', 1], ['E5', 4],
          ['G5', 0.5], ['B5', 0.5], ['C6', 1], ['B5', 1], ['G5', 1], ['F5', 2], ['E5', 1], ['F5', 1],
          ['G5', 1], ['F5', 1], ['E5', 1], ['B4', 1], ['C5', 4],
          ['E5', 1], ['F5', 1], ['G5', 2], ['B5', 1], ['G5', 1], ['F5', 2],
          ['E5', 1], ['F5', 0.5], ['E5', 0.5], ['C5', 1], ['B4', 1], ['C5', 4],
        ],
      },
      { instrument: 'koto', level: 0.4, notes: Array.from({ length: 6 }, () => [['C3', 4], ['G2', 4]] as const).flat() },
    ],
    taiko: pattern([[0, 'don'], [1.5, 'ka'], [2, 'don'], [3, 'ka']], 12),
  },
  {
    // 月見 (original): moon viewing; an unhurried flute in the yo scale, koto underneath.
    title: '月見 Tsukimi',
    beat: 0.42,
    parts: [
      {
        instrument: 'fue',
        level: 0.85,
        notes: [
          ['D5', 1], ['E5', 1], ['G5', 2], ['A5', 1], ['G5', 1], ['E5', 2],
          ['D5', 1], ['E5', 1], ['G5', 1], ['A5', 1], ['B5', 4],
          ['A5', 1], ['G5', 1], ['E5', 1], ['G5', 1], ['A5', 2], ['G5', 1], ['E5', 1],
          ['D5', 4],
        ],
      },
      { instrument: 'koto', level: 0.4, notes: [['D3', 4], ['G2', 4], ['D3', 4], ['A2', 4], ['D3', 4], ['G2', 4], ['D3', 4]] },
    ],
    taiko: [[0, 'don'], [24, 'don']],
  },
  {
    // 花見 (original): a cherry-blossom picnic; a cheerful koto tune in the yo scale over a koto bass.
    title: '花見 Hanami',
    beat: 0.3,
    parts: [
      {
        instrument: 'koto',
        level: 0.9,
        notes: [
          ['G4', 0.5], ['A4', 0.5], ['B4', 1], ['D5', 1], ['B4', 1], ['A4', 1], ['G4', 1], ['E4', 2],
          ['G4', 1], ['A4', 1], ['B4', 0.5], ['D5', 0.5], ['E5', 1], ['D5', 4],
          ['E5', 1], ['D5', 1], ['B4', 1], ['A4', 1], ['G4', 1], ['A4', 0.5], ['G4', 0.5], ['E4', 1], ['D4', 1],
          ['E4', 1], ['G4', 1], ['A4', 1], ['B4', 1], ['G4', 4],
          ['D5', 0.5], ['B4', 0.5], ['G4', 3],
        ],
      },
      { instrument: 'koto', level: 0.4, notes: Array.from({ length: 9 }, () => [['G2', 2], ['D3', 2]] as const).flat() },
      { instrument: 'kane', level: 0.35, notes: Array.from({ length: 9 }, () => [['G6', 1], ['-', 3]] as const).flat() },
    ],
    taiko: [],
  },
  {
    // 竹林 (original): a bamboo grove; long, breathy shakuhachi notes in the in scale, sparse koto.
    title: '竹林 Chikurin',
    beat: 0.55,
    parts: [
      {
        instrument: 'fue',
        level: 0.9,
        notes: [
          ['B4', 3], ['C5', 1], ['B4', 2], ['A4', 2],
          ['F4', 3], ['E4', 1], ['F4', 2], ['A4', 2],
          ['B4', 2], ['A4', 1], ['F4', 1], ['E4', 2],
        ],
      },
      {
        instrument: 'koto',
        level: 0.4,
        notes: [['-', 2], ['E3', 2], ['-', 2], ['A2', 2], ['-', 2], ['F2', 2], ['-', 2], ['E2', 2], ['-', 2], ['E2', 4]],
      },
    ],
    taiko: [],
  },
  {
    // 盆踊り (original): a Bon dance; flute and bell over a steady dance beat, yo scale.
    title: '盆踊り Bon Odori',
    beat: 0.28,
    parts: [
      {
        instrument: 'fue',
        level: 0.8,
        notes: [
          ['E5', 1], ['E5', 1], ['G5', 1], ['A5', 1], ['G5', 1], ['E5', 1], ['D5', 2],
          ['E5', 1], ['G5', 1], ['A5', 1], ['B5', 1], ['A5', 2], ['G5', 2],
          ['A5', 1], ['A5', 1], ['B5', 1], ['D6', 1], ['B5', 1], ['A5', 1], ['G5', 2],
          ['E5', 1], ['G5', 1], ['A5', 0.5], ['G5', 0.5], ['E5', 1], ['D5', 4],
          ['E5', 1], ['D5', 1], ['B4', 2], ['D5', 4],
        ],
      },
      { instrument: 'kane', level: 0.4, notes: Array.from({ length: 20 }, () => [['D6', 1], ['-', 1]] as const).flat() },
    ],
    taiko: pattern([[0, 'don'], [1, 'ka'], [2, 'don'], [2.5, 'don'], [3, 'ka']], 10),
  },
  {
    // 波の音 (original): waves; rolling koto arpeggios in the miyako-bushi scale, a high koto line above.
    title: '波の音 Nami no Oto',
    beat: 0.3,
    parts: [
      {
        instrument: 'koto',
        level: 0.75,
        notes: [
          ...(['A', 'A', 'F', 'E', 'A', 'F', 'E', 'E', 'A'] as const).flatMap((root) =>
            ({
              A: ['A3', 'E4', 'F4', 'A4', 'B4', 'A4', 'F4', 'E4'],
              F: ['F3', 'A3', 'B3', 'C4', 'E4', 'C4', 'B3', 'A3'],
              E: ['E3', 'B3', 'C4', 'E4', 'F4', 'E4', 'C4', 'B3'],
            })[root].map((n) => [n, 0.5] as const),
          ),
          ['A3', 4],
        ],
      },
      {
        instrument: 'koto',
        level: 0.6,
        notes: [
          ['-', 4], ['C6', 4], ['B5', 4], ['A5', 4], ['-', 4],
          ['F5', 2], ['E5', 2], ['C5', 4], ['B4', 4], ['-', 4], ['A4', 4],
        ],
      },
    ],
    taiko: [],
  },
  {
    // 祇園の夜 (original): a stately night procession; flute, a bell every bar, deep drum.
    title: '祇園の夜 Gion no Yoru',
    beat: 0.38,
    parts: [
      {
        instrument: 'fue',
        level: 0.85,
        notes: [
          ['A4', 2], ['B4', 1], ['D5', 1], ['E5', 2], ['D5', 2],
          ['B4', 1], ['A4', 1], ['B4', 2], ['G4', 4],
          ['A4', 1], ['B4', 1], ['D5', 1], ['E5', 1], ['G5', 2], ['E5', 2],
          ['D5', 1], ['E5', 0.5], ['D5', 0.5], ['B4', 2], ['A4', 4],
        ],
      },
      { instrument: 'kane', level: 0.45, notes: Array.from({ length: 8 }, () => [['E6', 1], ['-', 3]] as const).flat() },
    ],
    taiko: [[0, 'don'], [8, 'don'], [16, 'don'], [24, 'don'], [28, 'don'], [31, 'don']],
  },
  {
    // 千鳥 (original): plovers over the shore; quick, twittering koto in the yo scale.
    title: '千鳥 Chidori',
    beat: 0.22,
    parts: [
      {
        instrument: 'koto',
        level: 0.85,
        notes: [
          ...Array.from({ length: 3 }, () =>
            [
              ['B5', 0.5], ['A5', 0.5], ['G5', 0.5], ['E5', 0.5], ['D5', 1], ['E5', 1],
              ['G5', 0.5], ['A5', 0.5], ['B5', 1], ['D6', 2],
              ['B5', 0.5], ['A5', 0.5], ['G5', 0.5], ['A5', 0.5], ['B5', 1], ['G5', 1],
              ['E5', 2], ['D5', 2],
            ] as const,
          ).flat(),
          ['G5', 4],
        ],
      },
      { instrument: 'koto', level: 0.4, notes: [...Array.from({ length: 6 }, () => [['G2', 4], ['D3', 4]] as const).flat(), ['G2', 4]] },
    ],
    taiko: [],
  },
  {
    // 夕焼け (original): sunset; a wistful flute in the in scale, koto beneath, ending at home on A.
    title: '夕焼け Yūyake',
    beat: 0.45,
    parts: [
      {
        instrument: 'fue',
        level: 0.85,
        notes: [
          ['E5', 1], ['C5', 1], ['B4', 2], ['A4', 1], ['B4', 1], ['C5', 2],
          ['E5', 1], ['F5', 1], ['E5', 1], ['C5', 1], ['B4', 4],
          ['C5', 1], ['B4', 1], ['A4', 2], ['F4', 1], ['E4', 1], ['F4', 1], ['B4', 1],
          ['A4', 2],
        ],
      },
      { instrument: 'koto', level: 0.4, notes: [['A2', 4], ['F2', 4], ['A2', 4], ['E2', 4], ['F2', 4], ['E2', 4], ['A2', 2]] },
    ],
    taiko: [],
  },
]

let lastPicked = -1

/** A random CHANCE tune, never the same one twice in a row. `random` is injectable for tests. */
export function pickChanceTune(random: () => number = Math.random): Tune {
  let i = Math.floor(random() * CHANCE_TUNES.length) % CHANCE_TUNES.length
  if (i === lastPicked) i = (i + 1) % CHANCE_TUNES.length
  lastPicked = i
  return CHANCE_TUNES[i]
}
