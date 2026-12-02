/**
 * Test helper: a stand-in 2D context that records every call (with its arguments) and every property
 * set (fillStyle, font, …), so tests can check *where* things are drawn, not just how often.
 */
export interface Call {
  readonly name: string
  readonly args: readonly unknown[]
}

export function fakeContext() {
  const calls: Call[] = []
  const sets: { readonly prop: string; readonly value: unknown }[] = []
  const gradient = { addColorStop() {} }
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (_target, prop) => (...args: unknown[]) => {
      calls.push({ name: String(prop), args })
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return gradient
      if (prop === 'measureText') return { width: 0 }
    },
    set: (_target, prop, value) => {
      sets.push({ prop: String(prop), value })
      return true
    },
  })
  const named = (name: string) => calls.filter((c) => c.name === name)
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    calls,
    sets,
    named,
    count: (name: string) => named(name).length,
    texts: () => named('fillText').map((c) => String(c.args[0])),
    values: (prop: string) => sets.filter((s) => s.prop === prop).map((s) => s.value),
  }
}

/** Rounds so float noise from arithmetic doesn't break equality checks. */
export const near = (n: unknown) => Math.round(Number(n) * 1e6) / 1e6
