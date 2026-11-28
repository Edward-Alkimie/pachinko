/**
 * Minimal reader for Godot 4 text scenes (.tscn): sub-resources and nodes with their
 * properties. Values stay as raw text; the helpers below turn the ones we need into
 * numbers, vectors and transforms.
 */

export interface Section {
  /** Header word: `gd_scene`, `ext_resource`, `sub_resource`, `node`, ... */
  readonly kind: string
  /** Header attributes, e.g. `type`, `id`, `name`, `parent`, `groups` (raw text). */
  readonly attrs: Readonly<Record<string, string>>
  /** `key = value` lines below the header (raw text, multi-line values joined). */
  readonly props: Readonly<Record<string, string>>
}

export interface SceneNode {
  /** Path from the scene root: '' for the root, then e.g. `Machine/Pins/Pin0`. */
  readonly path: string
  readonly name: string
  readonly type: string
  /** Path of the parent node, `null` for the root. */
  readonly parent: string | null
  readonly groups: readonly string[]
  readonly props: Readonly<Record<string, string>>
}

export interface Resource {
  readonly type: string
  readonly props: Readonly<Record<string, string>>
}

export interface Scene {
  readonly resources: ReadonlyMap<string, Resource>
  /** In file order: a parent always comes before its children. */
  readonly nodes: readonly SceneNode[]
}

export type Vec3 = readonly [number, number, number]

/** 3×3 basis as rows (Godot's text order) plus the origin. */
export interface Transform {
  readonly basis: readonly [Vec3, Vec3, Vec3]
  readonly origin: Vec3
}

export const IDENTITY: Transform = {
  basis: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  origin: [0, 0, 0],
}

/** True while `text` has an open bracket or string, i.e. the value goes on to the next line. */
function isOpen(text: string): boolean {
  let depth = 0
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') depth--
  }
  return inString || depth > 0
}

/** Splits `[node name="A" type="B" groups=["x"]]` into its kind and attributes. */
export function parseHeader(line: string): { kind: string; attrs: Record<string, string> } {
  const inner = line.trim().replace(/^\[/, '').replace(/\]$/, '')
  const space = inner.search(/\s/)
  const kind = space < 0 ? inner : inner.slice(0, space)
  const attrs: Record<string, string> = {}
  let rest = space < 0 ? '' : inner.slice(space + 1)
  while (rest.trim()) {
    const m = /^\s*([\w/]+)=/.exec(rest)
    if (!m) throw new Error(`bad section header: ${line}`)
    rest = rest.slice(m[0].length)
    let end = 0
    while (end < rest.length && (isOpen(rest.slice(0, end)) || !/\s/.test(rest[end]))) end++
    attrs[m[1]] = rest.slice(0, end)
    rest = rest.slice(end)
  }
  return { kind, attrs }
}

export function parseSections(text: string): Section[] {
  const sections: { kind: string; attrs: Record<string, string>; props: Record<string, string> }[] = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.startsWith('[')) {
      sections.push({ ...parseHeader(line), props: {} })
      continue
    }
    const m = /^([\w/:.]+)\s*=\s*(.*)$/.exec(line)
    if (!m || sections.length === 0) continue
    let value = m[2]
    while (isOpen(value) && i + 1 < lines.length) value += '\n' + lines[++i]
    sections[sections.length - 1].props[m[1]] = value
  }
  return sections
}

/** `"text"` → `text`. */
export function unquote(raw: string): string {
  const m = /^"((?:[^"\\]|\\.)*)"$/.exec(raw.trim())
  if (!m) throw new Error(`expected a quoted string, got ${raw}`)
  return m[1].replace(/\\(.)/g, '$1')
}

export function parseScene(text: string): Scene {
  const resources = new Map<string, Resource>()
  const nodes: SceneNode[] = []
  for (const s of parseSections(text)) {
    if (s.kind === 'sub_resource') {
      resources.set(unquote(s.attrs.id), { type: unquote(s.attrs.type), props: s.props })
    } else if (s.kind === 'node') {
      const name = unquote(s.attrs.name)
      const parentAttr = s.attrs.parent === undefined ? null : unquote(s.attrs.parent)
      const parent = parentAttr === null ? null : parentAttr === '.' ? '' : parentAttr
      const path = parent === null ? '' : parent === '' ? name : `${parent}/${name}`
      const groups = s.attrs.groups ? [...s.attrs.groups.matchAll(/"([^"]*)"/g)].map((g) => g[1]) : []
      nodes.push({ path, name, type: s.attrs.type ? unquote(s.attrs.type) : '', parent, groups, props: s.props })
    }
  }
  return { resources, nodes }
}

// ---------------------------------------------------------------- values

function args(raw: string, ctor: string): number[] {
  const m = new RegExp(`^\\s*${ctor}\\(([^)]*)\\)\\s*$`).exec(raw)
  if (!m) throw new Error(`expected ${ctor}(...), got ${raw}`)
  return m[1].split(',').map(parseNumber)
}

export function parseNumber(raw: string): number {
  const v = raw.trim()
  const n = Number(v)
  if (v === '' || !Number.isFinite(n)) throw new Error(`expected a number, got "${raw}"`)
  return n
}

export function parseVector3(raw: string): Vec3 {
  const a = args(raw, 'Vector3')
  if (a.length !== 3) throw new Error(`Vector3 needs 3 values: ${raw}`)
  return [a[0], a[1], a[2]]
}

export function parseTransform(raw: string): Transform {
  const a = args(raw, 'Transform3D')
  if (a.length !== 12) throw new Error(`Transform3D needs 12 values: ${raw}`)
  return {
    basis: [
      [a[0], a[1], a[2]],
      [a[3], a[4], a[5]],
      [a[6], a[7], a[8]],
    ],
    origin: [a[9], a[10], a[11]],
  }
}

/** `SubResource("BoxShape3D_abc")` → `BoxShape3D_abc`. */
export function parseSubResource(raw: string): string {
  const m = /^\s*SubResource\("([^"]+)"\)\s*$/.exec(raw)
  if (!m) throw new Error(`expected SubResource("..."), got ${raw}`)
  return m[1]
}

/** Numbers, booleans, strings and number arrays (`[1, 2]` or `Array[int]([1, 2])`). */
export function parseLiteral(raw: string): number | boolean | string | number[] {
  const v = raw.trim()
  if (v === 'true') return true
  if (v === 'false') return false
  if (v.startsWith('"')) return unquote(v)
  const arr = /^(?:Array\[\w+\]\()?\[([^\]]*)\]\)?$/.exec(v)
  if (arr) return arr[1].trim() === '' ? [] : arr[1].split(',').map(parseNumber)
  return parseNumber(v)
}

// ---------------------------------------------------------------- transforms

export function transformOf(node: { readonly props: Readonly<Record<string, string>> }): Transform {
  return node.props.transform ? parseTransform(node.props.transform) : IDENTITY
}

/** Maps a point through the transform. */
export function apply(t: Transform, v: Vec3): Vec3 {
  const b = t.basis
  return [
    b[0][0] * v[0] + b[0][1] * v[1] + b[0][2] * v[2] + t.origin[0],
    b[1][0] * v[0] + b[1][1] * v[1] + b[1][2] * v[2] + t.origin[1],
    b[2][0] * v[0] + b[2][1] * v[1] + b[2][2] * v[2] + t.origin[2],
  ]
}

/** parent ∘ child: the child's transform expressed in the parent's space. */
export function compose(parent: Transform, child: Transform): Transform {
  const p = parent.basis
  const c = child.basis
  const row = (i: number): Vec3 => [
    p[i][0] * c[0][0] + p[i][1] * c[1][0] + p[i][2] * c[2][0],
    p[i][0] * c[0][1] + p[i][1] * c[1][1] + p[i][2] * c[2][1],
    p[i][0] * c[0][2] + p[i][1] * c[1][2] + p[i][2] * c[2][2],
  ]
  return { basis: [row(0), row(1), row(2)], origin: apply(parent, child.origin) }
}

/** Local axis `i` (0 = x, 1 = y, 2 = z) in parent space, i.e. basis column `i`; includes scale. */
export function axis(t: Transform, i: 0 | 1 | 2): Vec3 {
  return [t.basis[0][i], t.basis[1][i], t.basis[2][i]]
}

/** Global transform of every node, by path. */
export function globalTransforms(scene: Scene): Map<string, Transform> {
  const out = new Map<string, Transform>()
  for (const n of scene.nodes) {
    const parent = n.parent === null ? IDENTITY : out.get(n.parent)
    if (!parent) throw new Error(`node ${n.path} comes before its parent ${n.parent}`)
    out.set(n.path, compose(parent, transformOf(n)))
  }
  return out
}
