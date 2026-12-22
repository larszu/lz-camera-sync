/**
 * Camera scenes: every setting of a camera as a named snapshot in software.
 * Unlike the private backup a scene belongs to no camera and no operator — it
 * can be saved to a file, compared with any camera and recalled in part.
 *
 * The file carries the model, never a serial number or a name of a person.
 */

import { groupOf, isSyncable, priority, type GroupId } from './catalog'
import { DTC, sameValue, type PropValue } from './ptp'
import { DPC_ExposureProgramMode, propertyName, type PropDesc } from './sony'
import { snapshotFrom, type ApplyReport, type StoredValue } from './sync'

export interface Scene {
  id: string
  name: string
  model: string
  firmware?: string
  takenAt: string
  values: StoredValue[]
}

export const SCENE_FORMAT = 'lz-camera-scene'
export const SCENE_VERSION = 1

/**
 * What the camera holds now. Reads only: values behind another exposure mode
 * (see readBehindMode) would need a mode change and are left out, so a scene
 * can be saved while the camera is on air.
 */
export function sceneFrom(props: PropDesc[], info: { model: string; deviceVersion?: string }, name: string, id: string, now = new Date()): Scene {
  return { id, name, model: info.model, firmware: info.deviceVersion, takenAt: now.toISOString(), values: snapshotFrom(props) }
}

// ── File ─────────────────────────────────────────────────────────────────

/** Codes as hex with their name, so a file can be read and compared by eye. */
export function encodeScene(s: Scene): string {
  const { name, model, firmware, takenAt } = s
  const values = s.values.map((v) => ({ code: `0x${v.code.toString(16).toUpperCase()}`, name: propertyName(v.code), dataType: v.dataType, value: v.value }))
  return JSON.stringify({ format: SCENE_FORMAT, version: SCENE_VERSION, name, model, firmware, takenAt, values }, null, 2)
}

const SCALARS = new Set<number>([DTC.INT8, DTC.UINT8, DTC.INT16, DTC.UINT16, DTC.INT32, DTC.UINT32])

function validValue(dataType: number, v: unknown): v is PropValue {
  if (SCALARS.has(dataType)) return Number.isInteger(v)
  if (dataType === DTC.INT64 || dataType === DTC.UINT64) return typeof v === 'string' && /^-?\d+$/.test(v)
  if (dataType === DTC.STR) return typeof v === 'string'
  return SCALARS.has(dataType & ~0x4000) && (dataType & 0x4000) !== 0 && Array.isArray(v) && v.every(Number.isInteger)
}

export class SceneFileError extends Error {
  constructor(readonly reason: 'notAScene' | 'version' | 'damaged') {
    super(`scene file: ${reason}`)
  }
}

/** Reads a scene file. A damaged value rejects the file; nothing is dropped silently. */
export function parseScene(text: string, id: string): Scene {
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(text)
  } catch {
    throw new SceneFileError('notAScene')
  }
  if (raw?.format !== SCENE_FORMAT) throw new SceneFileError('notAScene')
  if (raw.version !== SCENE_VERSION) throw new SceneFileError('version')
  const { name, model, firmware, takenAt, values } = raw
  if (typeof name !== 'string' || typeof model !== 'string' || typeof takenAt !== 'string' || Number.isNaN(Date.parse(takenAt)) || !Array.isArray(values)) throw new SceneFileError('damaged')
  const seen = new Set<number>()
  const parsed = values.map((v): StoredValue => {
    const code = /^0x[0-9a-f]{4}$/i.test(v?.code) ? parseInt(v.code, 16) : NaN
    if (!code || seen.has(code) || !Number.isInteger(v.dataType) || !validValue(v.dataType, v.value)) throw new SceneFileError('damaged')
    seen.add(code)
    return { code, dataType: v.dataType, value: v.value }
  })
  return { id, name, model, firmware: typeof firmware === 'string' ? firmware : undefined, takenAt, values: parsed.filter((v) => isSyncable(v.code)) }
}

// ── Compare ──────────────────────────────────────────────────────────────

/**
 * same: nothing to do · differs: can be written · locked: the camera's current
 * mode does not allow it · notOffered: this camera has no such value ·
 * missing: this camera has no such setting
 */
export type SceneState = 'same' | 'differs' | 'locked' | 'notOffered' | 'missing'

export interface SceneRow {
  code: number
  name: string
  group: GroupId
  now?: PropValue
  scene: PropValue
  state: SceneState
}

const offers = (p: PropDesc, v: PropValue) => {
  if (p.values) return p.values.some((x) => sameValue(x, v))
  if (p.range) return Number(v) >= Number(p.range.min) && Number(v) <= Number(p.range.max)
  return true
}

export function compareScene(current: PropDesc[], scene: Scene): SceneRow[] {
  const byCode = new Map(current.map((p) => [p.code, p]))
  const mode = byCode.get(DPC_ExposureProgramMode)
  const bringsMode = !!mode && scene.values.some((v) => v.code === mode.code && !sameValue(v.value, mode.current) && offers(mode, v.value))
  return scene.values
    .map((v): SceneRow => {
      const p = byCode.get(v.code)
      const row = { code: v.code, name: propertyName(v.code), group: groupOf(v.code), now: p?.current, scene: v.value }
      if (!p || p.dataType !== v.dataType) return { ...row, state: 'missing' }
      // What the automatic happens to show says nothing about the scene's own mode.
      if (sameValue(p.current, v.value) && (p.writable || !bringsMode)) return { ...row, state: 'same' }
      if (!offers(p, v.value)) return { ...row, state: 'notOffered' }
      return { ...row, state: p.writable ? 'differs' : 'locked' }
    })
    .sort((a, b) => priority(a.code) - priority(b.code) || a.code - b.code)
}

/**
 * What a recall writes when the operator changes nothing: every known setting
 * that differs. Settings without a known meaning stay out until picked by
 * hand. Locked ones come along if the scene also brings the exposure mode —
 * apply() tries them again once that is set.
 */
export function defaultPick(rows: SceneRow[]): Set<number> {
  const bringsMode = rows.some((r) => r.code === DPC_ExposureProgramMode && r.state === 'differs')
  return new Set(rows.filter((r) => r.group !== 'other' && (r.state === 'differs' || (r.state === 'locked' && bringsMode))).map((r) => r.code))
}

export const pickFrom = (scene: Scene, codes: Set<number>): StoredValue[] => scene.values.filter((v) => codes.has(v.code))

/**
 * What puts the camera back after a recall. A value written after the recall had
 * changed the exposure mode belongs to that mode: it is written back there, then
 * the old mode returns with its own values.
 */
export function undoValues(report: ApplyReport): StoredValue[] {
  return report.applied.map(({ code, dataType, from, mode }) => ({ code, dataType, value: from, ...(mode !== undefined && { mode }) }))
}
