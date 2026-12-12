import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { Config, currentDesignMode, resolveConfig } from '../src/config.ts'
import { updateVolatile } from '@deepseek-ai/cosmokit'
import { Config as BundleConfig, resolvePaths } from '../../index.mjs'

describe('resolved application configuration', () => {
  it('projects only the live design setting and forwards updates without overriding storage or permission settings', () => {
    const home = resolve('example')
    const fields = Object.entries(BundleConfig.dict).filter(([, field]: any) => field.meta.volatile)
    expect(fields.map(([name]) => name)).toEqual(['designMode'])
    const defaults = BundleConfig({dataRoot:home, appCards:{concurrency:2, hostRoots:[home]}})
    const running = resolveConfig(Config(resolvePaths(defaults).apps))
    expect(running).toMatchObject({dataPath:resolve(home,'app-cards'), concurrency:2, hostRoots:[home]})
    expect(currentDesignMode(running)).toBe('auto')
    expect(resolvePaths().apps.designMode).toBe('auto')
    updateVolatile(defaults.designMode, BundleConfig({designMode:'free'}).designMode)
    expect(currentDesignMode(running)).toBe('free')
    updateVolatile(defaults.designMode, BundleConfig({designMode:'auto'}).designMode)
    expect(currentDesignMode(running)).toBe('auto')
    expect(() => BundleConfig({designMode:'guess'})).toThrow()
    expect(() => resolveConfig({dataPath:home, designMode:'guess' as 'auto'})).toThrow()
  })

  it('shares all Loader defaults with direct construction and detaches mutable root lists', () => {
    const roots = [resolve('.')]
    const input = { dataPath: resolve('applications'), hostRoots: roots }
    const result = resolveConfig(input)
    expect(result).toEqual(Config(input))
    expect(result).toMatchObject({
      concurrency: 4, maxPendingRuns: 128, maxNotificationClients: 64,
      maxPendingNotificationFrames: 128, executionTimeoutMs: 60000, maxJsonBytes: 262144,
    })
    roots.push(resolve('other'))
    expect(result.hostRoots).toEqual([resolve('.')])
  })

  it('retains deployment overrides and requires explicit absolute execution roots', () => {
    const dataPath = resolve('applications')
    expect(resolveConfig({ dataPath, concurrency: 2, agentProvider: 'fixture', agentModel: 'fixture' }))
      .toMatchObject({ dataPath, concurrency: 2, agentProvider: 'fixture', agentModel: 'fixture' })
    expect(() => resolveConfig({ dataPath: 'relative' })).toThrow('absolute dataPath')
    expect(() => resolveConfig({ dataPath, hostRoots: ['relative'] })).toThrow('hostRoot')
    expect(() => resolveConfig({ dataPath, agentProvider: 'fixture' })).toThrow('together')
    expect(() => resolveConfig({ dataPath, concurrency: 0 })).toThrow()
  })
})
