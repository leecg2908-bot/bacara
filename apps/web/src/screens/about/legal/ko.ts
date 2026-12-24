// 검토 전 초안. 앱이 실제로 하는 일만 적는다. 회사명, 연락처, 시행일, 법적 약속을 지어내지 않는다.
import type { LegalDocuments, LegalSection } from './types.ts'

function numberSections(sections: readonly LegalSection[]): LegalSection[] {
  return sections.map((section, index) => ({ ...section, title: `${index + 1}. ${section.title}` }))
}

export function createKoLegal({ capture }: { capture: boolean }): LegalDocuments {
  return {
    terms: {
      status: 'draft',
      effectiveDate: null,
      sections: [
        {
          id: 'service',
          title: '1. 이 앱이 하는 일',
          paragraphs: [
            capture
              ? '바카라 게임의 결과를 직접 입력하거나 사용자가 고른 화면에서 읽어 기록하고, 로드로 정리해 보여 주는 도구입니다.'
              : '바카라 게임의 결과를 직접 입력해 기록하고, 로드로 정리해 보여 주는 도구입니다.',
          ],
        },
        { id: 'limits', title: '2. 하지 않는 일', paragraphs: ['베팅, 결제, 게임 기능이 없습니다.', '다음 결과를 예측하거나 베팅을 권하지 않습니다. 지난 결과는 다음 결과에 영향을 주지 않습니다.'] },
        { id: 'records', title: '3. 기록의 보관', paragraphs: ['기록은 이 기기의 브라우저 저장소에 보관합니다. 로그인하면 여러 기기에서 볼 수 있도록 서버에도 저장합니다.', '로그인하지 않은 상태에서 브라우저의 사이트 데이터를 지우거나 기기를 바꾸면 기록이 사라질 수 있습니다. 남겨야 하는 기록은 파일로 내보내 주세요.'] },
        {
          id: 'user',
          title: '4. 사용자가 확인할 것',
          paragraphs: [
            capture
              ? '직접 입력하거나 화면에서 읽은 기록이 실제 결과와 같은지는 사용자가 확인합니다.'
              : '직접 입력하거나 백업 파일에서 가져온 기록이 실제 결과와 같은지는 사용자가 확인합니다.',
            '거주 지역의 법과 이용 중인 다른 서비스의 약관은 사용자가 확인합니다.',
          ],
        },
        { id: 'pending', title: '5. 아직 정하지 않은 것', paragraphs: ['운영자 정보, 문의처, 이용 연령, 책임 범위, 약관 변경 절차, 시행일은 법률 검토 후 정합니다.'] },
      ],
    },
    privacy: {
      status: 'draft',
      effectiveDate: null,
      sections: numberSections([
        {
          id: 'data',
          title: '저장하는 정보',
          paragraphs: [
            '슈 기록: 슈 이름, 판 결과와 페어, 기록 시각, 입력 방식',
            '설정: 언어, 표시 문자, 진동, 왼손 배치, 단축키 등의 선택과 처음 안내를 확인한 시각',
            ...(capture ? ['자동 인식을 쓸 때만: 화면 종류, 공유한 화면의 크기, 그 안에서 로드 판이 있는 위치, 저장한 시각'] : []),
            '로그인할 때만: 이메일 주소. 로그인 코드와 로그인 상태를 확인하는 값, 요청 횟수를 제한하기 위한 이메일과 접속 주소는 원문 대신 해시로 저장합니다.',
          ],
        },
        {
          id: 'storage',
          title: '저장하는 곳',
          paragraphs: [
            '로그인하지 않으면 위 정보는 이 기기의 브라우저 저장소에만 보관하고 서버로 보내지 않습니다.',
            capture
              ? '로그인하면 이메일 주소와 슈 기록을 서버에도 저장합니다. 설정과 로드 판의 위치는 서버로 보내지 않습니다.'
              : '로그인하면 이메일 주소와 슈 기록을 서버에도 저장합니다. 설정은 서버로 보내지 않습니다.',
            '로그인 코드를 보내기 위해 이메일 주소를 메일 발송 서비스에 전달합니다.',
          ],
        },
        ...(capture
          ? [
              {
                id: 'screen',
                title: '화면 이미지',
                paragraphs: [
                  '자동 인식을 시작하고 화면을 고르면 그 화면에서 로드 판을 읽습니다. 소리는 받지 않습니다.',
                  '읽는 일은 이 기기 안에서만 합니다. 화면 이미지를 저장하거나 서버로 보내지 않고, 읽은 결과만 슈 기록으로 저장합니다.',
                ],
              },
            ]
          : []),
        {
          id: 'export',
          title: '파일 내보내기',
          paragraphs: ['내보내기를 누를 때만 기록 파일을 이 기기에 저장하고, 가져오기를 누를 때만 사용자가 고른 백업 파일을 이 기기에서 읽습니다. 저장한 파일은 사용자가 관리합니다.'],
        },
        {
          id: 'delete',
          title: '삭제',
          paragraphs: [
            capture
              ? '설정의 "기기 기록 삭제"로 슈 기록과 저장된 로드 판의 위치를 지울 수 있습니다. 언어와 설정은 남습니다.'
              : '설정의 "기기 기록 삭제"로 이 기기의 슈 기록을 지울 수 있습니다. 언어와 설정은 남습니다.',
            '브라우저에서 이 사이트의 데이터를 지우면 설정까지 지워집니다.',
            '로그아웃해도 기기 기록과 서버 기록은 남습니다. 계정 화면의 "계정 삭제"로 계정과 서버의 슈 기록을 지울 수 있습니다.',
          ],
        },
        { id: 'pending', title: '아직 정하지 않은 것', paragraphs: ['서버에 보관하는 기간, 메일 발송 서비스, 웹 주소에 접속할 때 호스팅 서버가 처리하는 정보, 운영자 정보, 문의처, 시행일은 출시 전 검토에서 정합니다.'] },
      ]),
    },
  }
}

export const ko: LegalDocuments = createKoLegal({ capture: true })
