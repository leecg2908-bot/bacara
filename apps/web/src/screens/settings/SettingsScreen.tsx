import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'

export function SettingsScreen() {
  const { t } = useI18n()
  return <AppShell title={t.settings.title}>{null}</AppShell>
}
