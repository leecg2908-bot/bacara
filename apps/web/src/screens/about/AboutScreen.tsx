import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'

export type AboutDocument = 'guide' | 'terms' | 'privacy'

export function AboutScreen({ document }: { document: AboutDocument }) {
  const { t } = useI18n()
  return <AppShell title={t.about.title}>{document}</AppShell>
}
