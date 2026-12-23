import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'

export function CaptureScreen() {
  const { t } = useI18n()
  return <AppShell title={t.capture.title} records>{null}</AppShell>
}
