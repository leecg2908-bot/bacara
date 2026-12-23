import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'

export function ScoreboardScreen() {
  const { t } = useI18n()
  return <AppShell title={t.board.title} variant="board" records>{null}</AppShell>
}
