/**
 * Reads literal values out of a GDScript file: `@export var name := value` defaults and
 * `const NAME := value` constants. Values that are not plain literals (calls, vectors,
 * nested arrays) are left out.
 */
import { parseLiteral } from './tscn'

export type Literal = number | boolean | string | number[] | string[]

/** Drops a trailing `# comment` that is not inside a string. */
export function stripComment(line: string): string {
  let inString = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === '#') return line.slice(0, i).trimEnd()
  }
  return line.trimEnd()
}

function literal(raw: string): Literal | undefined {
  // `var x := 1.0:` ends with the setter's colon.
  const v = raw.trim().replace(/:$/, '').trim()
  if (/^\[\s*"/.test(v)) {
    try {
      const arr: unknown = JSON.parse(v)
      if (Array.isArray(arr) && arr.every((s) => typeof s === 'string')) return arr as string[]
    } catch {
      return undefined
    }
    return undefined
  }
  try {
    return parseLiteral(v)
  } catch {
    return undefined
  }
}

const EXPORT_VAR = /^@export\w*[^\n]*?\bvar\s+(\w+)\s*(?::\s*[\w[\]]+\s*)?:?=\s*(.+)$/
const CONST = /^const\s+(\w+)\s*(?::\s*[\w[\]]+\s*)?:?=\s*(.+)$/

function collect(script: string, pattern: RegExp): Record<string, Literal> {
  const out: Record<string, Literal> = {}
  for (const line of script.split(/\r?\n/)) {
    const m = pattern.exec(stripComment(line))
    if (!m) continue
    const value = literal(m[2])
    if (value !== undefined) out[m[1]] = value
  }
  return out
}

/** `@export` defaults with a literal value, by variable name. */
export function parseExports(script: string): Record<string, Literal> {
  return collect(script, EXPORT_VAR)
}

/** Top-level constants with a literal value, by name. */
export function parseConsts(script: string): Record<string, Literal> {
  return collect(script, CONST)
}
