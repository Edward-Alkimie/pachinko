/**
 * The Lantern Falls scene as exported from Godot (main.tscn) by `npm run export:layout`
 * (scripts/src/godot/extractScene.ts) into `scene.generated.ts`. The three.js view builds from it.
 *
 * Units and axes are Godot's (≈ metres, y up), the same as three.js. Colours are sRGB values.
 */

export type Rgba = readonly [number, number, number, number]
/** 3×3 basis as rows, then the origin: 12 numbers, relative to the parent node. */
export type Matrix = readonly number[]

export type Geometry =
  | { readonly kind: 'box'; readonly size: readonly [number, number, number] }
  | { readonly kind: 'sphere'; readonly radius: number; readonly height: number }
  | { readonly kind: 'cylinder'; readonly top: number; readonly bottom: number; readonly height: number }
  | { readonly kind: 'torus'; readonly inner: number; readonly outer: number }
  | { readonly kind: 'prism'; readonly size: readonly [number, number, number] }

export interface MaterialExport {
  readonly color: Rgba
  readonly metalness: number
  readonly roughness: number
  /** Emission colour × energy; `null` when the material does not glow. */
  readonly emissive: { readonly color: Rgba; readonly energy: number } | null
  readonly transparent: boolean
  readonly unshaded: boolean
}

export interface NodeExport {
  readonly path: string
  readonly parent: string | null
  readonly name: string
  readonly kind: 'group' | 'mesh' | 'omni' | 'directional' | 'label' | 'particles' | 'camera'
  readonly matrix: Matrix
  readonly visible: boolean
  readonly mesh?: { readonly geometry: Geometry; readonly material: number; readonly castShadow: boolean }
  readonly light?: { readonly color: Rgba; readonly energy: number; readonly range: number; readonly shadow: boolean }
  readonly label?: {
    readonly text: string
    readonly fontSize: number
    readonly pixelSize: number
    readonly color: Rgba
    readonly outlineSize: number
  }
  readonly particles?: {
    readonly amount: number
    readonly lifetime: number
    readonly emitting: boolean
    readonly direction: readonly [number, number, number]
    readonly spread: number
    readonly velocity: readonly [number, number]
    readonly gravity: readonly [number, number, number]
    readonly scale: readonly [number, number]
    readonly color: Rgba
    readonly boxExtents: readonly [number, number, number] | null
    readonly size: number
  }
  readonly camera?: { readonly fov: number }
}

export interface SceneExport {
  readonly source: { readonly scene: string; readonly sha256: string }
  readonly environment: {
    readonly background: Rgba
    readonly ambient: { readonly color: Rgba; readonly energy: number }
    readonly glow: { readonly enabled: boolean; readonly intensity: number; readonly bloom: number }
  }
  readonly materials: readonly MaterialExport[]
  readonly nodes: readonly NodeExport[]
}
