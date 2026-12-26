const env = (import.meta as { readonly env?: Readonly<Record<string, string | undefined>> }).env

/** 아직 배포하지 않은 단계의 화면으로 가는 버튼과 링크를 숨긴다. 비활성으로 보여 주지 않는다. */
export const features = {
  // 실제 라이브 화면 확인(gate:p3)과 누적 3,000판 검증 전까지 1차 선출시 기본값은 끈다. 개발·회귀 시험에서는 VITE_ENABLE_CAPTURE=true로 켠다.
  capture: env?.VITE_ENABLE_CAPTURE === 'true',
  floating: true,
  // 안드로이드 앱은 화면을 불러오기 전에 이 이름을 넣어 둔다. 서버 주소를 넣고 만든 앱이면 androidApp.ts가 시작할 때 다시 켠다.
  account: !('Capacitor' in globalThis),
  // 다음 판 확률 실험 (docs/planning/09-prediction-design.md). 운영 기본 빌드의 "예측하지 않는다"는 약속을 지키려고 기본값은 끈다.
  prediction: env?.VITE_ENABLE_PREDICTION === 'true',
} satisfies Record<string, boolean>
