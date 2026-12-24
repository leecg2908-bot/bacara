import { useCallback, useEffect, useId, useState } from 'react'
import { shoesToJson } from '@scoreboard/core'
import type { Shoe } from '@scoreboard/core'
import { useAccount, useDevice, useRecorder, useServices, useSync } from '../../app/ServicesContext.ts'
import { Dialog } from '../../dialogs/Dialog.tsx'
import { fileName } from '../../downloadFile.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { returnFocus } from '../../layout/keepFocus.ts'
import { useToast } from '../../layout/Toast.tsx'
import { useSaveFile } from '../../useSaveFile.ts'

/** 저장된 슈. 읽는 중이면 null, 읽지 못하면 'error'. */
function useStoredShoes(): Shoe[] | 'error' | null {
  const { shoes } = useServices()
  const [list, setList] = useState<Shoe[] | 'error' | null>(null)
  useEffect(() => {
    let alive = true
    let latest = 0
    const load = () => {
      const request = ++latest
      const apply = (value: Shoe[] | 'error') => alive && request === latest && setList(value)
      shoes.list().then(apply, () => apply('error'))
    }
    load()
    const unsubscribe = shoes.subscribe(load)
    return () => {
      alive = false
      unsubscribe()
    }
  }, [shoes])
  return list
}

/** 저장에 실패한 판도 빠지지 않도록 지금 기록 중인 슈는 메모리의 것을 쓴다. */
function withCurrent(stored: Shoe[], current: Shoe | null): Shoe[] {
  if (!current) return stored
  const found = stored.some((shoe) => shoe.id === current.id)
  return found ? stored.map((shoe) => (shoe.id === current.id ? current : shoe)) : [current, ...stored]
}

export function DataSection() {
  const { t, format } = useI18n()
  const words = t.settings
  const { android } = useServices()
  const saveFile = useSaveFile()
  const stored = useStoredShoes()
  const { shoe: current } = useRecorder()
  const { isWriter } = useDevice()
  const [confirming, setConfirming] = useState(false)
  const id = useId()

  const shoes = Array.isArray(stored) ? withCurrent(stored, current) : null
  const exportReason = stored === 'error' ? words.listFailed : shoes === null ? t.common.loading : shoes.length === 0 ? words.noShoes : null
  const clearReason = !isWriter ? words.clearNotWriter : null
  const close = useCallback(() => setConfirming(false), [])

  const exportAll = () => {
    if (!shoes) return
    const today = new Date()
    const date = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
    saveFile(fileName(`baccarat-scoreboard-${date}`, 'json'), shoesToJson(shoes), 'application/json')
  }

  return (
    <section className="panel settings-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{words.data}</h2>

      <div className="settings-action">
        <p className="settings-hint">{(android ? t.android : words).exportHint}</p>
        <button type="button" className="button" disabled={exportReason !== null} aria-describedby={exportReason ? `${id}-export` : undefined} onClick={exportAll}>
          {words.exportAll}
        </button>
        {exportReason && (
          <p id={`${id}-export`} className="settings-reason">
            {exportReason}
          </p>
        )}
      </div>

      <div className="settings-action">
        <p className="settings-hint">{words.clearHint}</p>
        <button
          type="button"
          className="button button-danger"
          disabled={clearReason !== null || shoes === null}
          aria-describedby={clearReason ? `${id}-clear` : undefined}
          onClick={() => setConfirming(true)}
        >
          {words.clear}
        </button>
        {clearReason && (
          <p id={`${id}-clear`} className="settings-reason">
            {clearReason}
          </p>
        )}
      </div>

      {confirming && <ClearDialog message={format(words.clearCount, { count: shoes?.length ?? 0 })} onClose={close} />}
    </section>
  )
}

function ClearDialog({ message, onClose }: { message: string; onClose: () => void }) {
  const { t, format } = useI18n()
  const words = t.settings
  const { clearDevice } = useServices()
  const { isWriter } = useDevice()
  const signedIn = useAccount().status !== 'signed-out'
  const { pendingCount } = useSync()
  const toast = useToast()
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  const busy = state === 'busy'

  const clear = async () => {
    const pressed = document.activeElement
    setState('busy')
    try {
      await clearDevice()
    } catch {
      setState('failed')
      returnFocus(pressed)
      return
    }
    onClose()
    toast.show({ message: words.cleared })
  }

  return (
    <Dialog title={words.clear} onClose={busy ? undefined : onClose}>
      <p>{message}</p>
      <p>
        <strong>{words.irreversible}</strong>
      </p>
      {signedIn && <p>{words.clearKeepsServer}</p>}
      {signedIn && pendingCount > 0 && (
        <p>
          <strong>{format(words.clearUnsynced, { count: pendingCount })}</strong>
        </p>
      )}
      <p className="muted">{words.clearKeeps}</p>
      {state === 'failed' && (
        <p className="settings-error" role="alert">
          {words.clearFailed}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="button" disabled={busy} onClick={onClose}>
          {t.common.cancel}
        </button>
        <button type="button" className="button button-danger" disabled={busy || !isWriter} onClick={() => void clear()}>
          {words.confirmClear}
        </button>
      </div>
    </Dialog>
  )
}
