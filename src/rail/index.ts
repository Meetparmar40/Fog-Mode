import { Tick, type CreateSource } from '../../contracts/index.ts'
import { replay } from './fixtures.ts'
import { railCoreSource } from './source.ts'

export { assess } from './assess.ts'

export const createSource: CreateSource = ({ source, reserve, transport, permissions }) => {
  if (source === 'railcore' && transport && permissions)
    return railCoreSource(reserve, transport, permissions, 8000)
  return {
    async load(tick) {
      if (source !== 'synthetic') throw Error('Provider transport or permissions not configured')
      return replay(Tick.parse(tick))
    },
  }
}
