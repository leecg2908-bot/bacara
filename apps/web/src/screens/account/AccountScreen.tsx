import { useEffect } from 'react'
import { useAccount, useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'
import { AccountDetails } from './AccountDetails.tsx'
import { SignIn } from './SignIn.tsx'
import './account.css'

export function AccountScreen() {
  const { t } = useI18n()
  const { account: service } = useServices()
  const account = useAccount()
  const signedIn = account.status === 'signed-in'
  // 다른 기기에서 모두 로그아웃했을 수 있어 열 때 한 번 확인한다.
  useEffect(() => {
    if (signedIn) void service.refresh()
  }, [service, signedIn])

  return (
    <AppShell title={t.account.title}>
      <div className="account">
        {account.status === 'signed-in' ? <AccountDetails email={account.email} /> : <SignIn expiredEmail={account.status === 'expired' ? account.email : null} />}
      </div>
    </AppShell>
  )
}
