import { useEffect, useRef } from 'react'
import { useAccount, useReadable, useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'
import { keepFocus } from '../../layout/keepFocus.ts'
import { removedMark } from '../../sync/accountService.ts'
import { AccountDetails } from './AccountDetails.tsx'
import { FinishRemoval } from './FinishRemoval.tsx'
import { SignIn } from './SignIn.tsx'
import './account.css'

export function AccountScreen() {
  const { t } = useI18n()
  const { account: service } = useServices()
  const account = useAccount()
  const signedIn = account.status === 'signed-in'
  const isRemoved = useReadable(removedMark) && account.status !== 'signed-out'
  // 다른 기기에서 모두 로그아웃했을 수 있어 열 때 한 번 확인한다.
  useEffect(() => {
    if (signedIn) void service.refresh()
  }, [service, signedIn])
  // 로그인하거나 로그아웃하면 누른 버튼이 화면과 함께 사라진다.
  const shown = useRef(signedIn)
  useEffect(() => {
    if (shown.current !== signedIn) requestAnimationFrame(keepFocus)
    shown.current = signedIn
  }, [signedIn])

  return (
    <AppShell title={t.account.title}>
      <div className="account">
        {isRemoved && <FinishRemoval />}
        {account.status === 'signed-in' ? (
          <AccountDetails email={account.email} isRemoved={isRemoved} />
        ) : (
          !isRemoved && <SignIn expiredEmail={account.status === 'expired' ? account.email : null} />
        )}
      </div>
    </AppShell>
  )
}
