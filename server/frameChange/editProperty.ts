import { propertyRequest, type PropertySnapshot, type StoredEdit } from '../../shared/componentPropertyCommand.ts'
import { workerOperation } from '../workerOperation.ts'

export interface PropertyInput {
  snapshot: PropertySnapshot
  principal: string
  command: unknown
  /** the edit it takes back */
  prior?: StoredEdit
  /** the source it is made on, where that was checked already */
  verified?: PropertySnapshot['source'] | null
}

/** What a property edit makes of a frame's stored source. */
export const prepareProperty = ({ snapshot, principal, command, prior, verified }: PropertyInput) =>
  workerOperation('edit a property', snapshot.canvasId, () => {
    const request = propertyRequest('server', snapshot.canvasId, principal, command)
    return request.kind === 'request' ? request.prepare(snapshot, prior, verified) : request
  })
