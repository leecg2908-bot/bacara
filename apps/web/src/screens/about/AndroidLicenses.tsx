// 목록은 apps/android의 checkLicenses가 만들고, 앱에 실제로 들어가는 라이브러리와 같은지 검사한다.
import libraries from '../../../../../LICENSES/android-libraries.txt?raw'
import apacheLicense from '../../../../../LICENSES/apache-2.0.txt?raw'
import capacitorLicense from '../../../../../LICENSES/capacitor.txt?raw'
import { License } from './License.tsx'

export function AndroidLicenses() {
  return (
    <>
      <License name="Capacitor (MIT)" use="androidShell" text={capacitorLicense} />
      <License name="AndroidX, Kotlin, Guava, JSpecify (Apache-2.0)" use="androidLibrary" text={`${libraries}\n${apacheLicense}`} />
    </>
  )
}
