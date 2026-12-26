import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { parseShoeExport, planImport } from '@scoreboard/core'
import type { ImportAction, Shoe } from '@scoreboard/core'
import { useAccount, useDevice, useServices } from '../../app/ServicesContext.ts'
import { Dialog } from '../../dialogs/Dialog.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { keepFocus, returnFocus } from '../../layout/keepFocus.ts'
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
  const { android } = useServices()
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const shoesRef = useRef(shoes)
  useEffect(() => {
    shoesRef.current = shoes
  }, [shoes])
  const latest = useRef(0)
  const [opened, setOpened] = useState<{ shoes: readonly Shoe[]; backup: readonly Shoe[] } | null>(null)
  const [failure, setFailure] = useState<'importInvalid' | 'importNewer' | 'importFailed' | null>(null)
  const id = useId()
  const close = useCallback(() => {
    setOpened(null)
    // 시스템의 파일 선택 창을 거치면 열었던 버튼에서 초점이 빠져 있을 수 있다.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) trigger.current?.focus()
      keepFocus()
    })
  }, [])

  const read = async (file: File) => {
    const request = ++latest.current
    setFailure(null)
    if (file.size > MAX_FILE_BYTES) {
      setFailure('importInvalid')
      return
    }
    let text: string
    try {
      text = await file.text()
    } catch {
      if (request === latest.current) setFailure('importFailed')
      return
    }
    if (request !== latest.current) return
    const result = parseShoeExport(text)
    if (!result.ok) {
      const { code } = result.error
      // 새 앱이 버전을 올리지 않고 키만 더하기도 한다. 이 앱이 아는 키가 빠졌으면 invalid-value라 여기에 오지 않는다.
      setFailure(code === 'unknown-version' || code === 'unknown-key' ? 'importNewer' : 'importInvalid')
      return
    }
    const current = shoesRef.current
    if (!current) {
      setFailure('importFailed')
      return
    }
    setOpened({ shoes: current, backup: result.value })
  }

  return (
    <div className="settings-action">
      <p className="settings-hint">{words.importHint}</p>
      <button
        ref={trigger}
        type="button"
        className="button"
        disabled={reason !== null}
        aria-describedby={reason ? `${id}-reason` : undefined}
        onClick={() => input.current?.click()}
      >
        {words.importFile}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        // 안드로이드 WebView는 application/json만 걸면 다른 앱에서 받은 .json 파일을 고르지 못하게 막는다.
        accept={android ? undefined : '.json,application/json'}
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
      {opened && <ImportDialog shoes={opened.shoes} backup={opened.backup} onClose={close} />}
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
  const { isWriter } = useDevice()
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
    toast.show({ message: count > 0 ? format(words.imported, { count }) : words.importNothing })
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
          <button type="button" className="button button-primary" disabled={busy || !isWriter} onClick={() => void add()}>
            {words.confirmImport}
          </button>
        )}
      </div>
    </Dialog>
  )
}
