import { useCallback, useId, useRef, useState } from 'react'
import { parseShoeExport, planImport } from '@scoreboard/core'
import type { ImportAction, Shoe } from '@scoreboard/core'
import { useAccount, useServices } from '../../app/ServicesContext.ts'
import { Dialog } from '../../dialogs/Dialog.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { returnFocus } from '../../layout/keepFocus.ts'
import { useToast } from '../../layout/Toast.tsx'

/** 200판짜리 슈 5,000개가 넘는 크기. 영상 같은 파일을 잘못 고르면 읽다가 앱이 멈춘다. */
const MAX_FILE_BYTES = 100 * 1024 * 1024

interface ImportBackupProps {
  /** 이 기기의 슈. 읽지 못했으면 null */
  shoes: readonly Shoe[] | null
  /** 지금 가져올 수 없는 이유 */
  reason: string | null
}

export function ImportBackup({ shoes, reason }: ImportBackupProps) {
  const { t } = useI18n()
  const words = t.settings
  const input = useRef<HTMLInputElement>(null)
  const [backup, setBackup] = useState<readonly Shoe[] | null>(null)
  const [failure, setFailure] = useState<'importInvalid' | 'importNewer' | null>(null)
  const id = useId()
  const close = useCallback(() => setBackup(null), [])

  const read = async (file: File) => {
    setFailure(null)
    const result = file.size > MAX_FILE_BYTES ? null : await file.text().then(parseShoeExport, () => null)
    if (result?.ok) setBackup(result.value)
    else setFailure(result?.error.code === 'unknown-version' ? 'importNewer' : 'importInvalid')
  }

  return (
    <div className="settings-action">
      <p className="settings-hint">{words.importHint}</p>
      <button type="button" className="button" disabled={reason !== null} aria-describedby={reason ? `${id}-reason` : undefined} onClick={() => input.current?.click()}>
        {words.importFile}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept=".json,application/json"
        onChange={({ currentTarget }) => {
          const file = currentTarget.files?.[0]
          // 비워 두지 않으면 같은 파일을 다시 골랐을 때 알리지 않는다.
          currentTarget.value = ''
          if (file) void read(file)
        }}
      />
      {reason && (
        <p id={`${id}-reason`} className="settings-reason">
          {reason}
        </p>
      )}
      {failure && (
        <p className="settings-error" role="alert">
          {words[failure]}
        </p>
      )}
      {backup && shoes && <ImportDialog shoes={shoes} backup={backup} onClose={close} />}
    </div>
  )
}

const LINES = [
  ['new', 'importNew'],
  ['copy', 'importCopy'],
  ['same', 'importSame'],
] as const satisfies readonly (readonly [ImportAction, string])[]

function ImportDialog({ shoes, backup, onClose }: { shoes: readonly Shoe[]; backup: readonly Shoe[]; onClose: () => void }) {
  const { t, format } = useI18n()
  const words = t.settings
  const { shoes: store } = useServices()
  const signedIn = useAccount().status !== 'signed-out'
  const toast = useToast()
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  const busy = state === 'busy'
  // 넣는 순간 목록이 바뀌어도 닫힐 때까지 보여 준 수를 그대로 둔다.
  const [plan] = useState(() => planImport(shoes, backup))
  const hasNew = plan.some(({ action }) => action !== 'same')

  const add = async () => {
    const pressed = document.activeElement
    setState('busy')
    let count: number
    try {
      count = await store.importShoes(backup)
    } catch {
      setState('failed')
      returnFocus(pressed)
      return
    }
    onClose()
    toast.show({ message: format(words.imported, { count }) })
  }

  return (
    <Dialog title={words.importFile} onClose={busy ? undefined : onClose}>
      {!hasNew && <p>{words.importNothing}</p>}
      {LINES.map(([action, line]) => {
        const count = plan.filter((item) => item.action === action).length
        return count > 0 && <p key={action}>{format(words[line], { count })}</p>
      })}
      {hasNew && signedIn && <p className="muted">{words.importSyncs}</p>}
      {state === 'failed' && (
        <p className="settings-error" role="alert">
          {words.importFailed}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="button" disabled={busy} onClick={onClose}>
          {hasNew ? t.common.cancel : t.common.close}
        </button>
        {hasNew && (
          <button type="button" className="button button-primary" disabled={busy} onClick={() => void add()}>
            {words.confirmImport}
          </button>
        )}
      </div>
    </Dialog>
  )
}
