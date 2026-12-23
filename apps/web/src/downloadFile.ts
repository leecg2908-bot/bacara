/** 기기에 파일로 저장한다. 서버로 보내지 않는다. */
export function downloadFile(name: string, content: string, type: 'application/json' | 'text/csv'): void {
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  // 일부 브라우저는 클릭 직후에 주소를 없애면 내려받지 못한다.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** 파일 이름에 쓸 수 없는 문자를 뺀다. */
export function fileName(name: string, extension: string): string {
  const safe = name.replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '')
  return `${safe || 'shoe'}.${extension}`
}
