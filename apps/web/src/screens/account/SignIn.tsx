import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { returnFocus } from '../../layout/keepFocus.ts'
import { ApiError } from '../../sync/apiClient.ts'
import { readSentCode, writeSentCode } from './sentCode.ts'
import { useAccountError } from './useAccountError.ts'

// 자세한 검사는 서버가 한다. 여기서는 오타만 거른다.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CODE_LENGTH = 6

export function SignIn({ expiredEmail }: { expiredEmail: string | null }) {
  const { t } = useI18n()
  const [initial] = useState(readSentCode)
  const [email, setEmail] = useState(initial?.email ?? expiredEmail ?? '')
  /** 보낸 코드를 쓸 수 있는 시각. 보내기 전에는 null */
  const [expiresAt, setExpiresAt] = useState(initial?.expiresAt ?? null)
  const [returned, setReturned] = useState(false)
  const onSent = (until: number) => {
    writeSentCode({ email: email.trim(), expiresAt: until })
    setExpiresAt(until)
  }
  return (
    <>
      {expiredEmail !== null && expiresAt === null && <p className="panel account-warning">{t.account.expired}</p>}
      {expiresAt === null ? (
        <EmailForm email={email} onChange={setEmail} onSent={onSent} focus={returned} />
      ) : (
        <CodeForm
          email={email.trim()}
          expiresAt={expiresAt}
          onResent={onSent}
          onChangeEmail={() => {
            writeSentCode(null)
            setReturned(true)
            setExpiresAt(null)
          }}
        />
      )}
    </>
  )
}

interface EmailFormProps {
  email: string
  onChange: (email: string) => void
  onSent: (expiresAt: number) => void
  focus: boolean
}

function EmailForm({ email, onChange, onSent, focus }: EmailFormProps) {
  const { t } = useI18n()
  const words = t.account.email
  const { account } = useServices()
  const describe = useAccountError()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focus) input.current?.focus()
  }, [focus])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const address = email.trim()
    if (!EMAIL.test(address)) {
      setError(t.account.error.email)
      input.current?.focus()
      return
    }
    const pressed = document.activeElement
    setBusy(true)
    setError(null)
    try {
      onSent((await account.requestCode(address)).expiresAt)
    } catch (cause) {
      setError(describe(cause))
      setBusy(false)
      returnFocus(pressed)
    }
  }

  return (
    <section className="panel account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{words.title}</h2>
      <p>{words.intro}</p>
      <p className="muted">{words.upload}</p>
      {/* 브라우저의 영어 오류 풍선 대신 화면의 언어로 알린다. */}
      <form className="account-form" noValidate onSubmit={(event) => void submit(event)}>
        <label htmlFor={`${id}-email`}>{words.label}</label>
        <input
          ref={input}
          id={`${id}-email`}
          className="account-input"
          type="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={254}
          value={email}
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : `${id}-error`}
          onChange={(event) => onChange(event.target.value)}
        />
        {error !== null && (
          <p id={`${id}-error`} className="account-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="button button-primary" disabled={busy}>
          {busy ? words.sending : words.submit}
        </button>
      </form>
    </section>
  )
}

interface CodeFormProps {
  email: string
  expiresAt: number
  onResent: (expiresAt: number) => void
  onChangeEmail: () => void
}

function CodeForm({ email, expiresAt, onResent, onChangeEmail }: CodeFormProps) {
  const { t, format, clock } = useI18n()
  const words = t.account.code
  const { account } = useServices()
  const describe = useAccountError()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  /** 이 코드로는 더 시도할 수 없다. */
  const [spent, setSpent] = useState(false)
  const [resent, setResent] = useState(false)
  const [busy, setBusy] = useState(false)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])

  const run = async (job: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError(null)
    setResent(false)
    try {
      await job()
      setBusy(false)
    } catch (cause) {
      setBusy(false)
      setError(describe(cause))
      if (cause instanceof ApiError && cause.attemptsRemaining === 0) setSpent(true)
      input.current?.focus()
    }
  }
  const ready = code.length === CODE_LENGTH && !spent && !busy
  const submit = (event: FormEvent) => {
    event.preventDefault()
    // 성공하면 계정 상태가 바뀌어 이 화면이 사라진다.
    if (ready) void run(() => account.verify(email, code).then(() => writeSentCode(null)))
  }
  const resend = () =>
    run(async () => {
      onResent((await account.requestCode(email)).expiresAt)
      setCode('')
      setSpent(false)
      setResent(true)
      input.current?.focus()
    })

  return (
    <section className="panel account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{words.title}</h2>
      <p>{format(words.sent, { email })}</p>
      <p className="muted">{format(words.expires, { time: clock(expiresAt) })}</p>
      <form className="account-form" noValidate onSubmit={submit}>
        <label htmlFor={`${id}-code`}>{words.label}</label>
        <input
          ref={input}
          id={`${id}-code`}
          className="account-input account-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : `${id}-error`}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH))}
        />
        {error !== null && (
          <p id={`${id}-error`} className="account-error" role="alert">
            {error}
          </p>
        )}
        <p className="account-note" role="status">
          {resent ? words.resent : ''}
        </p>
        <button type="submit" className="button button-primary" disabled={!ready}>
          {words.submit}
        </button>
      </form>
      <div className="account-actions">
        <button type="button" className="button" disabled={busy} onClick={() => void resend()}>
          {words.resend}
        </button>
        <button type="button" className="button" disabled={busy} onClick={onChangeEmail}>
          {words.changeEmail}
        </button>
      </div>
    </section>
  )
}
