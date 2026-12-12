type FieldType = 'slider' | 'number' | 'text' | 'checkbox' | 'choice'
type Candidate = {
  type: FieldType | 'auto'
  initial: string | number | boolean
  options?: readonly string[]
  min?: number
  max?: number
  step?: number
}

/** The renderer can change, never the input's domain, step, or payload type. */
export function selectField(f: Candidate): FieldType {
  if (f.type !== 'auto') return f.type
  if (typeof f.initial === 'boolean') return 'checkbox'
  if (typeof f.initial === 'string') return f.options ? 'choice' : 'text'
  const {min, max, step} = f
  if (min === undefined || max === undefined || step === undefined ||
      ![min, max, step, f.initial].every(Number.isFinite) ||
      step <= 0 || max <= min || f.initial < min || f.initial > max) return 'number'

  // On a narrow panel dense tracks are imprecise. Do not let a native range
  // control round off a value or make an endpoint unreachable.
  const ticks = (max - min) / step
  const aligned = (n: number) => Math.abs(n - Math.round(n)) < 1e-7
  if (!aligned(ticks) || !aligned((f.initial - min) / step)) return 'number'
  const stops = Math.round(ticks)
  if (stops < 2 || stops > 100) return 'number'
  // Fine adjustment and a dense scale each favour a numeric editor. A short
  // track can still afford fractional steps, as with a sampling temperature.
  const spacing = stops <= 50 ? 2 : 1
  const precision = Number.isInteger(step) ? 2 : step >= 0.1 && aligned(step * 100) ? 1 : 0
  return spacing + precision >= 3 ? 'slider' : 'number'
}

export function choicePresentation(options: readonly string[]): 'inline' | 'select' | 'search' {
  if (options.length > 12) return 'search'
  if (options.length < 2 || options.length > 4) return 'select'
  // Approximate the space occupied by translated labels; radio controls wrap
  // at actual container width. Long model identifiers stay in a bounded picker.
  const widths = options.map(label => Array.from(label).reduce((n, c) => n + (c.codePointAt(0)! > 255 ? 2 : 1), 0))
  return Math.max(...widths) <= 14 && widths.reduce((a, b) => a + b, 0) <= 36 ? 'inline' : 'select'
}
