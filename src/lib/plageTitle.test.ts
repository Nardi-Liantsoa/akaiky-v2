import { describe, expect, it } from 'vitest'
import { MESSAGES as messages } from '../i18n/messages'
import { plageTitle } from './plageTitle'

describe('plageTitle', () => {
  it('« École » devient « À l’école », un autre nom reste tel quel', () => {
    expect(plageTitle(' École ', messages.fr)).toBe('À l’école')
    expect(plageTitle('Devoirs', messages.fr)).toBe('Devoirs')
    expect(plageTitle('Sekoly', messages.mg)).toBe(messages.mg.parent.settings.live.atSchoolShort)
  })
})
