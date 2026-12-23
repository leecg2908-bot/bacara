export interface LegalSection {
  id: string
  title: string
  paragraphs: readonly string[]
}

export interface LegalText {
  /** 법률 검토를 마치기 전에는 draft다. P6의 배포 점검이 이 값을 확인한다. */
  status: 'draft' | 'reviewed'
  /** 'YYYY-MM-DD'. 정해지지 않았으면 null */
  effectiveDate: string | null
  sections: readonly LegalSection[]
}

export interface LegalDocuments {
  terms: LegalText
  privacy: LegalText
}
