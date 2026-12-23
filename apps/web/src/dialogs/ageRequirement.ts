/**
 * 임시값이다. 출시 국가와 법률 검토(H-06, H-07)가 끝나면 minimum을 정하고 status를 confirmed로 바꾼다.
 * 배포 점검은 provisional이면 실패한다.
 */
export const AGE_REQUIREMENT: { minimum: number; status: 'provisional' | 'confirmed' } = { minimum: 21, status: 'provisional' }
