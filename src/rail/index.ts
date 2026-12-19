import { Tick, type CreateSource } from '../../contracts/index.ts'
import { replay } from './fixtures.ts'

export { assess } from './assess.ts'

export const createSource: CreateSource = ({ source }) => ({
  async load(tick) {
    if (source !== 'synthetic') throw Error('Provider transport is not configured')
    return replay(Tick.parse(tick))
  },
})
