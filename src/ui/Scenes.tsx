/** Camera scenes in the camera sheet: save, import, export, compare, recall in part. */

import { useRef, useState } from 'react'
import { Download, Plus, Undo2, Upload } from 'lucide-react'
import { ALL_GROUPS, compareScene, defaultPick, encodeScene, formatValue, parseScene, SceneFileError, type GroupId, type Scene, type SceneState } from '../core'
import { nickname, recallScene, saveScene, undoScene } from './actions'
import { locale, propLabel, t, type Key } from './i18n'
import { newId, update, type Live, type Persisted } from './store'

const icon = { size: 18, strokeWidth: 1.5, strokeLinecap: 'square' as const, 'aria-hidden': true }
const PICKABLE: SceneState[] = ['differs', 'locked']

function download(s: Scene) {
  const url = URL.createObjectURL(new Blob([encodeScene(s)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${s.name.replace(/[^\p{L}\p{N} ._-]/gu, '_')}.lzscene.json`
  a.click()
  URL.revokeObjectURL(url)
}

export function ScenePanel({ l, data }: { l: Live; data: Persisted }) {
  const scenes = data.scenes ?? []
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  /** What the operator picked by hand; undefined = the suggestion. */
  const [picked, setPicked] = useState<Set<number>>()
  const file = useRef<HTMLInputElement>(null)

  const scene = scenes.find((s) => s.id === id)
  const rows = scene ? compareScene(l.props, scene) : []
  const open = rows.filter((r) => r.state !== 'same')
  const pickable = open.filter((r) => PICKABLE.includes(r.state))
  const chosen = picked ?? defaultPick(rows)
  const codes = new Set(pickable.filter((r) => chosen.has(r.code)).map((r) => r.code))
  const groups = ALL_GROUPS.filter((g) => open.some((r) => r.group === g))

  const choose = (sceneId: string) => {
    setId(sceneId)
    setPicked(undefined)
    setError('')
  }
  const pick = (list: number[], on: boolean) => {
    const next = new Set(codes)
    for (const c of list) if (on) next.add(c)
    else next.delete(c)
    setPicked(next)
  }
  const add = (s: Scene) => {
    update((d) => ({ ...d, scenes: [s, ...(d.scenes ?? [])] }))
    choose(s.id)
  }
  const load = async (f: File) => {
    try {
      add(parseScene(await f.text(), newId()))
    } catch (e) {
      setError(t(`sceneError_${e instanceof SceneFileError ? e.reason : 'damaged'}` as Key))
    }
  }
  const save = async () => {
    setError('')
    try {
      choose(await saveScene(l.serial, name.trim() || `${nickname(l.session.info.model)} · ${new Date().toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}`))
      setName('')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className="scenes">
      <p className="next-text">{t('sceneText')}</p>
      <div className="scene-save">
        <label className="field">
          <span>{t('sceneName')}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button disabled={!!l.busy} onClick={() => void save()}>
          <Plus {...icon} /> {t('sceneSave')}
        </button>
        <button onClick={() => file.current?.click()}>
          <Upload {...icon} /> {t('import')}
        </button>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void load(f)
          }}
        />
      </div>
      {error && (
        <p className="hint" role="alert">
          {error}
        </p>
      )}

      {scenes.length === 0 && <p className="muted small">{t('sceneNone')}</p>}
      <ul className="list">
        {scenes.map((s) => (
          <li key={s.id} className={s.id === id ? 'is-picked' : ''}>
            <button className="ghost scene-pick" aria-pressed={s.id === id} onClick={() => choose(s.id === id ? '' : s.id)}>
              {s.name}
              <small className="muted">
                {nickname(s.model)} · {new Date(s.takenAt).toLocaleDateString(locale)} · {s.values.length}
              </small>
            </button>
            <span>
              <button className="ghost icon-btn" onClick={() => download(s)} aria-label={`${t('export')}: ${s.name}`} title={t('export')}>
                <Download {...icon} />
              </button>
              <button className="ghost" onClick={() => update((d) => ({ ...d, scenes: (d.scenes ?? []).filter((x) => x.id !== s.id) }))}>
                {t('remove')}
              </button>
            </span>
          </li>
        ))}
      </ul>

      {scene && (
        <section aria-label={scene.name}>
          {scene.model !== l.session.info.model && <p className="hint">{t('sceneOtherModel', { scene: nickname(scene.model), camera: nickname(l.session.info.model) })}</p>}
          {open.length === 0 ? (
            <p className="muted">{t('sceneSame', { n: rows.length })}</p>
          ) : (
            <>
              <p className="muted small">{t('sceneDiffers', { n: open.length, same: rows.length - open.length })}</p>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('setting')}</th>
                      <th>{t('current')}</th>
                      <th>{t('scene')}</th>
                    </tr>
                  </thead>
                  {groups.map((g: GroupId) => {
                    const inGroup = open.filter((r) => r.group === g)
                    const can = inGroup.filter((r) => PICKABLE.includes(r.state)).map((r) => r.code)
                    const on = can.filter((c) => codes.has(c)).length
                    return (
                      <tbody key={g}>
                        <tr>
                          <th scope="rowgroup" colSpan={3}>
                            <label className="scene-check">
                              <input
                                type="checkbox"
                                disabled={can.length === 0}
                                checked={can.length > 0 && on === can.length}
                                ref={(el) => {
                                  if (el) el.indeterminate = on > 0 && on < can.length
                                }}
                                onChange={(e) => pick(can, e.target.checked)}
                              />
                              {t(`group_${g}` as Key)}
                            </label>
                          </th>
                        </tr>
                        {inGroup.map((r) => (
                          <tr key={r.code}>
                            <td>
                              <label className="scene-check">
                                <input type="checkbox" disabled={!PICKABLE.includes(r.state)} checked={codes.has(r.code)} onChange={(e) => pick([r.code], e.target.checked)} />
                                {propLabel(r.code, r.name)}
                              </label>
                            </td>
                            <td>{r.now === undefined ? '—' : formatValue(r.code, r.now)}</td>
                            <td className="is-changed">
                              {formatValue(r.code, r.scene)}
                              {r.state !== 'differs' && <small className="muted"> · {t(`scene_${r.state}` as Key)}</small>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    )
                  })}
                </table>
              </div>
              <div className="actions end">
                <button className="primary" disabled={!!l.busy || codes.size === 0} onClick={() => void recallScene(l.serial, scene, codes).then(() => setPicked(undefined))}>
                  {l.busy === 'scene' ? t('working_scene') : t('sceneRecall', { n: codes.size })}
                </button>
              </div>
            </>
          )}
        </section>
      )}
      {!!l.sceneUndo?.length && (
        <button disabled={!!l.busy} onClick={() => void undoScene(l.serial)}>
          <Undo2 {...icon} /> {t('sceneUndo', { n: l.sceneUndo.length })}
        </button>
      )}
    </div>
  )
}
