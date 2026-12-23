import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'

export function ShoeListScreen() {
  const { t } = useI18n()
  return <AppShell title={t.shoes.title}>{null}</AppShell>
}
