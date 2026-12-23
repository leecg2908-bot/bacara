export interface HelpLineEntry {
  name: string
  url: string
}

// 출시 국가가 정해지면 국가별 상담 기관을 여기에 넣는다 (P6, specs/screens/about.yaml).
// 확인하지 않은 기관 이름, 전화번호, 주소는 넣지 않는다.
export const HELP_LINES: readonly HelpLineEntry[] = []
