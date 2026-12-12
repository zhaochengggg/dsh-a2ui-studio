/** A presentation-only edit against an exact published version. No field here
 * can add an executable, change approval scope, or remove a sibling card. */
import {z} from 'zod/v3'
import {AppCardError} from './errors.ts'
import {intentSchema} from './auto-design.ts'
import {previewScenariosSchema} from './preview.ts'
import type {CardSnapshot,MachineId} from './types.ts'

const edit = z.object({
  kind:z.literal('EditSurface'), machineId:z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(64),
  revision:z.number().int().positive().safe(), surfaceId:z.string().min(1),
  intent:intentSchema, previews:previewScenariosSchema.optional(),
}).strict()

export async function expandEdit(input:unknown, read:(id:MachineId)=>Promise<CardSnapshot>) {
  if (!input || typeof input!=='object' || !('kind' in input) || input.kind!=='EditSurface') return input
  const change=edit.parse(input)
  const prior=(await read(change.machineId as MachineId)).declaration
  if (!prior || prior.revision+1!==change.revision) {
    throw new AppCardError('REVISION_CONFLICT','Read the current revision before editing this card')
  }
  const old=prior.ui.surfaces.find(s=>s.id===change.surfaceId)
  if (!old) throw new AppCardError('DECLARATION_INVALID','EditSurface needs an existing surfaceId')
  const surfaces=prior.ui.surfaces.map(s=>s!==old ? s : {id:s.id,appId:s.appId,order:s.order,intent:change.intent})
  const ui={...prior.ui,surfaces}
  if (change.previews) {
    const localCheck=(id:string)=>prior.checks[id]?.appId===old.appId
    const localRun=(id:string)=>prior.actions[id]?.appId===old.appId
    const scenarios=[...prior.ui.previewScenarios??[]]
    for (const sample of change.previews) {
      if (!Object.keys(sample.checks).every(localCheck) || sample.runs?.some(r=>!localRun(r.actionId))) {
        throw new AppCardError('DECLARATION_INVALID','Preview must reference only the edited application')
      }
      const i=scenarios.findIndex(s=>s.name===sample.name)
      if (i<0) scenarios.push(sample)
      else {
        const current=scenarios[i]!
        const runs=[...current.runs?.filter(r=>!localRun(r.actionId))??[],...sample.runs??[]]
        scenarios[i]={name:sample.name,checks:{...current.checks,...sample.checks},...(runs.length?{runs}:{})}
      }
    }
    ui.previewScenarios=scenarios
  }
  return {...prior,revision:change.revision,ui}
}
