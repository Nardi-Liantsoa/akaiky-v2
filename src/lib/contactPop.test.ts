import { describe, expect, it } from 'vitest'
import { isJustAdded, markAdded } from './contactPop'

describe('contactPop', () => {
  it('reconnaît le contact ajouté pendant 10 s, pas un autre', () => {
    markAdded('a')
    const t = Date.now()
    expect(isJustAdded('a', t)).toBe(true)
    expect(isJustAdded('b', t)).toBe(false)
    expect(isJustAdded('a', t + 10_001)).toBe(false)
  })
})
