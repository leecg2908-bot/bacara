/** 아직 배포하지 않은 단계의 화면으로 가는 버튼과 링크를 숨긴다. 비활성으로 보여 주지 않는다. */
export const features = {
  capture: true,
  floating: true,
  // 안드로이드 앱에는 아직 로그인할 서버 주소가 없다. 앱은 화면을 불러오기 전에 이 이름을 넣어 둔다.
  account: !('Capacitor' in globalThis),
} satisfies Record<string, boolean>
