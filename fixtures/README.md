# 인식 정답 데이터

`fixtures/<화면>/<슈>.json`. 영상은 저장소에 넣지 않는다. 형식 검사는 `tests/fixtures/shoeFixtures.test.ts`가 한다.

## 형식

| 필드 | 값 |
|---|---|
| `profileId` | 화면 종류. 폴더 이름과 같다 |
| `purpose` | `calibration`(색과 위치 기준을 맞춘 영상), `check`(기준을 맞출 때 쓰지 않은 확인용 영상). 정확도는 `check`로만 말한다 |
| `video` | `file`(파일 이름만), `width`, `height`, `durationSeconds`. 영상 하나에는 슈 하나만 두고, 정답 파일 하나에만 쓴다 |
| `panel` | 영상에서 로드 판의 `x`, `y`, `width`, `height`(화소) |
| `finalCounts` | 마지막 화면의 `total`, `banker`, `player`, `tie` |
| `rounds[].index` | 1부터 빠짐없이 |
| `rounds[].winner` | `banker`, `player`, `tie` |
| `rounds[].playerPair`, `bankerPair` | `true`, `false`, 확인할 수 없으면 `null` |
| `rounds[].resultAt` | 결과 배너가 처음 보인 영상 시각(초, 소수 첫째 자리). 배너 근거가 아니면 `null` |
| `rounds[].evidence` | `banner`(배너), `counts`(머리글 횟수 변화), `initial-road`(녹화 전에 끝난 판) |
| `rounds[].verified` | `banner`일 때만 `true` |

`initial-road`와 `counts`는 정답 근거가 약하므로 판독기의 정확도 계산에서 따로 다룬다.

## 만든 방법 (evolution-speed-mobile/shoe-01)

- 새로 끝난 판: 딜러 영상 위의 결과 배너 색과 글자로 승패를 정했다. 색 검출로 시각을 찾고 장면을 눈으로 확인했다. 대로, 구슬판, 중국점, 問路는 승패 판단에 쓰지 않았다.
- 대조: 로드 판 머리글의 판 수와 B/P/T 횟수 변화, 화면의 카드와 점수.
- 페어: 카드 표시의 처음 두 장(세로로 놓인 카드)의 숫자가 같은지로 정했다.
- 녹화 전에 끝난 판: 테이블 첫 화면의 대로를 눈으로 읽었다. 그래서 이 판들은 대로 판독기의 검증 근거가 아니다. 페어는 `null`이다.

## 넣으면 안 되는 정보

잔액과 금액, 닉네임, 접속 주소, 계정 정보, 화면 캡처 이미지. 정해진 필드 외의 것을 추가하지 않는다.
