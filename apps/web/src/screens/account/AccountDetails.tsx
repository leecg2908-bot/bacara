import { useCallback, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { useDevice, useServices, useSync } from '../../app/ServicesContext.ts'
import { Dialog } from '../../dialogs/Dialog.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { returnFocus } from '../../layout/keepFocus.ts'
import { useToast } from '../../layout/Toast.tsx'
import { Link } from '../../router.tsx'
import { SyncText } from './SyncText.tsx'
import { useAccountError } from './useAccountError.ts'
import { useSyncNow } from './useSyncNow.ts'

export function AccountDetails({ email, isRemoved }: { email: string; isRemoved: boolean }) {
  return (
    <>
      {!isRemoved && <AccountInfo email={email} />}
      <SessionActions />
    </>
  )
}

function AccountInfo({ email }: { email: string }) {
  const { t, format } = useI18n()
  const words = t.account.info
  const sync = useSync()
  const { isOnline } = useDevice()
  const { isAsked, syncNow } = useSyncNow()
  const id = useId()
  return (
    <section className="panel account-section" aria-labelledby={id}>
      <h2 id={id}>{words.title}</h2>
      <p className="account-email">{email}</p>
      <div>
        <SyncText isAsked={isAsked} />
        {sync.pendingCount > 0 && <p className="muted">{format(words.pending, { count: sync.pendingCount })}</p>}
      </div>
      <div className="account-actions">
        <button type="button" className="button" disabled={sync.state === 'syncing' || !isOnline} onClick={() => void syncNow()}>
          {words.syncNow}
        </button>
        <Link to="/shoes" className="button">
          {words.shoes}
        </Link>
      </div>
    </section>
  )
}

function SessionActions() {
  const { t } = useI18n()
  const words = t.account.session
  const { account } = useServices()
  const toast = useToast()
  const describe = useAccountError()
  const [dialog, setDialog] = useState<'logout' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const id = useId()
  const close = useCallback(() => setDialog(null), [])

  const logout = async () => {
    const pressed = document.activeElement
    setBusy(true)
    setError(null)
    try {
      await account.logout(false)
      toast.show({ message: words.loggedOut })
    } catch (cause) {
      setError(describe(cause))
      setBusy(false)
      returnFocus(pressed)
    }
  }

  return (
    <section className="panel account-section" aria-labelledby={id}>
      <h2 id={id}>{words.title}</h2>
      <p className="muted">{words.keeps}</p>
      <div className="account-actions">
        <button type="button" className="button" disabled={busy} onClick={() => void logout()}>
          {words.logout}
        </button>
        <button type="button" className="button" disabled={busy} onClick={() => setDialog('logout')}>
          {words.logoutAll}
        </button>
        <button type="button" className="button button-danger" disabled={busy} onClick={() => setDialog('delete')}>
          {words.delete}
        </button>
      </div>
      {error !== null && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}
      {dialog === 'logout' && <LogoutAllDialog onClose={close} />}
      {dialog === 'delete' && <DeleteAccountDialog onClose={close} />}
    </section>
  )
}

interface ConfirmProps {
  title: string
  confirm: string
  onConfirm: () => Promise<void>
  onClose: () => void
  children: ReactNode
}

function ConfirmDialog({ title, confirm, onConfirm, onClose, children }: ConfirmProps) {
  const { t } = useI18n()
  const describe = useAccountError()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    const pressed = document.activeElement
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
    } catch (cause) {
      setError(describe(cause))
      setBusy(false)
      returnFocus(pressed)
    }
  }
  return (
    <Dialog title={title} onClose={busy ? undefined : onClose}>
      {children}
      {error !== null && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="button" disabled={busy} onClick={onClose}>
          {t.common.cancel}
        </button>
        <button type="button" className="button button-danger" disabled={busy} onClick={() => void run()}>
          {confirm}
        </button>
      </div>
    </Dialog>
  )
}

function LogoutAllDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const words = t.account.session
  const { account } = useServices()
  const toast = useToast()
  const confirm = async () => {
    await account.logout(true)
    toast.show({ message: words.loggedOut })
  }
  return (
    <ConfirmDialog title={words.logoutAll} confirm={words.logout} onConfirm={confirm} onClose={onClose}>
      <p>{words.logoutAllBody}</p>
    </ConfirmDialog>
  )
}

function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const words = t.account.remove
  const { account, clearDevice } = useServices()
  const { isWriter } = useDevice()
  const toast = useToast()
  const [isChosen, setIsChosen] = useState(false)
  // 창을 연 사이에 다른 탭이 기록을 가져가면 그 탭의 기록이므로 고른 것을 무른다.
  const alsoDevice = isChosen && isWriter
  const confirm = async () => {
    // 서버를 먼저 지운다. 실패하면 기기 기록은 그대로 있다.
    await account.remove()
    try {
      if (alsoDevice) await clearDevice()
      toast.show(alsoDevice ? { message: words.doneAll, kind: 'cleared' } : { message: words.done })
    } catch {
      toast.show({ message: words.deviceFailed })
    }
  }
  return (
    <ConfirmDialog title={words.title} confirm={words.title} onConfirm={confirm} onClose={onClose}>
      <p>{words.body}</p>
      <p>
        <strong>{words.irreversible}</strong>
      </p>
      <label className="account-check">
        <input type="checkbox" checked={alsoDevice} disabled={!isWriter} onChange={(event) => setIsChosen(event.target.checked)} />
        <span>{words.alsoDevice}</span>
      </label>
      <p className="muted">{isWriter ? words.keepsDevice : t.settings.clearNotWriter}</p>
    </ConfirmDialog>
  )
}
