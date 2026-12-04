import type { MachineConfig } from './config'

export interface PocketCentre {
  readonly id: number
  readonly x: number
  readonly y: number
}

/** How far below the exit line the pocket labels sit: the middle of the pocket band (units). */
const LABEL_DROP = 8

/** Middle of each pocket, just below the exit line: where the pocket labels go. */
export function pocketCentres(config: MachineConfig): readonly PocketCentre[] {
  const y = config.exitY + LABEL_DROP
  return config.pockets.map((p) => ({ id: p.id, x: (p.xMin + p.xMax) / 2, y }))
}
