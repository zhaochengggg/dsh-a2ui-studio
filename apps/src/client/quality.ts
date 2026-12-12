import type { CheckObservation } from '../types.ts'

/** Availability of evidence is distinct from the health of the observed service. */
export type Quality = 'current' | 'unknown' | 'failed' | 'stale'

export function qualityOf(checks: readonly (CheckObservation | undefined)[], revision?: number, fresh = true): Quality {
  if (checks.some(check => check?.error !== undefined)) return 'failed'
  if (checks.some(check => !check)) return 'unknown'
  const now = Date.now()
  if (!fresh || checks.some(check => check && (check.stale || check.revision !== revision || !(check.expiresAt > now)))) return 'stale'
  return 'current'
}

export const evidenceText = {current:'',unknown:'暂无观测',failed:'观测失败',stale:'观测已过期'} as const
