import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { DiffText, Header, HoldButton, SpeakButton, Spinner, useNow } from '../components/ui'
import { player } from '../lib/audio'
import { assessScripted } from '../lib/azure'
import { type PronScore, addReviewItem, db, endOfToday, gradeReviewItem } from '../lib/db'
import { sameSentence } from '../lib/diff'
import { type Judgement, judgeAnswer } from '../lib/prompts'
import { LEVELS, pickQuestions } from '../lib/questions'
import { loadSettings, missingKeys } from '../lib/settings'
import { Recorder, speak } from '../lib/voice'

interface Item {
  ja: string
  answer: string
  grammar?: string
  questionId?: string
  reviewItemId?: number
}

interface Result {
  transcript: string
  pron: PronScore | null
  timedOut: boolean
  judgement?: Judgement
  judgeError?: string
}

type Phase = 'loading' | 'start' | 'ask' | 'recording' | 'recognizing' | 'shown' | 'saving'

export default function Drill() {
  const params = useParams()
  const mode = params.mode === 'review' ? 'review' : 'instant'
  const level = Number(params.level ?? 0)
  const navigate = useNavigate()
  const [settings] = useState(loadSettings)
  const [items, setItems] = useState<Item[]>([])
  const [idx, setIdx] = useState(0)
  const [phase, setPhase] = useState<Phase>('loading')
  const [results, setResults] = useState<Result[]>([])
  const [error, setError] = useState('')
  const [askedAt, setAskedAt] = useState(0)
  const now = useNow(100)
  const recorder = useRef<Recorder | null>(null)
  const pending = useRef<Promise<void>[]>([])
  const resultsRef = useRef<Result[]>([])

  const missing = missingKeys(settings)

  useEffect(() => {
    ;(async () => {
      if (mode === 'instant') {
        const l = LEVELS.find((x) => x.level === level)
        setItems(pickQuestions(level).map((q) => ({ ja: q.ja, answer: q.en, grammar: l?.grammar, questionId: q.id })))
      } else {
        const due = await db.reviewItems.where('nextDue').belowOrEqual(endOfToday()).sortBy('nextDue')
        setItems(due.slice(0, 20).map((r) => ({ ja: r.ja, answer: r.answer, reviewItemId: r.id })))
      }
      setPhase('start')
    })()
    return () => {
      player.stop()
      recorder.current?.close()
    }
  }, [mode, level])

  const setResult = (i: number, patch: Partial<Result>) => {
    const next = [...resultsRef.current]
    next[i] = { ...next[i], ...patch }
    resultsRef.current = next
    setResults(next)
  }

  const begin = async () => {
    setError('')
    try {
      recorder.current = new Recorder(settings)
      await recorder.current.open()
    } catch (e) {
      setError('マイクを使えませんでした。iPhoneの設定でSafariのマイクを許可してください。(' + (e as Error).message + ')')
      return
    }
    ask(0)
  }

  const ask = (i: number) => {
    player.stop()
    setIdx(i)
    setAskedAt(Date.now())
    setPhase('ask')
  }

  const showAnswer = (i: number) => {
    setPhase('shown')
    if (settings.autoPlayAnswer) speak(settings, items[i].answer).catch(() => {})
  }

  const judge = (i: number, transcript: string, pcm?: Int16Array) => {
    const item = items[i]
    const p = (async () => {
      const tasks: Promise<unknown>[] = [
        judgeAnswer(settings, item.ja, item.answer, transcript, item.grammar)
          .then((j) => setResult(i, { judgement: j }))
          .catch((e) => setResult(i, { judgeError: (e as Error).message })),
      ]
      // 模範解答と同じ文を言えたときは、模範解答をお手本にして採点し直す（完全さも出る）
      if (pcm && pcm.length && sameSentence(transcript, item.answer)) {
        tasks.push(
          assessScripted(settings, pcm, item.answer)
            .then((pron) => pron && setResult(i, { pron }))
            .catch(() => {}),
        )
      }
      await Promise.all(tasks)
    })()
    pending.current.push(p)
  }

  const timeout = () => {
    setResult(idx, {
      transcript: '',
      pron: null,
      timedOut: true,
      judgement: { correct: false, corrected: '', feedback_ja: '時間切れでした。模範解答を声に出して練習しましょう。' },
    })
    showAnswer(idx)
  }

  // 制限時間
  const remaining = phase === 'ask' ? Math.max(0, settings.timeLimit * 1000 - (now - askedAt)) : 0
  useEffect(() => {
    if (phase === 'ask' && askedAt && remaining === 0) timeout()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, phase])

  const onPress = () => {
    if (phase !== 'ask' || !recorder.current) return
    player.stop()
    // 模範解答の文と単語をヒントとして渡す（似た音の別の単語に聞き違えるのを減らす）
    const ans = items[idx].answer
    const words = [...new Set(ans.split(/\s+/).map((w) => w.replace(/[^A-Za-z']/g, '')).filter((w) => w.length > 1))]
    recorder.current.begin([ans.replace(/[.?!]+$/, ''), ...words])
    setPhase('recording')
  }

  const onRelease = async () => {
    if (!recorder.current?.recording) return
    setPhase('recognizing')
    const r = await recorder.current.end()
    const i = idx
    if (!r.text) {
      setError(r.error ? `音声認識エラー: ${r.error}` : '聞き取れませんでした。もう一度どうぞ。')
      setAskedAt(Date.now())
      setPhase('ask')
      return
    }
    setError('')
    setResult(i, { transcript: r.text, pron: r.pron, timedOut: false })
    judge(i, r.text, r.pcm)
    showAnswer(i)
  }

  const next = () => {
    if (idx + 1 < items.length) ask(idx + 1)
    else void save()
  }

  const save = async () => {
    setPhase('saving')
    player.stop()
    recorder.current?.close()
    await Promise.all(pending.current)
    const res = resultsRef.current
    const correctCount = res.filter((r) => r?.judgement?.correct).length
    const withPron = res.filter((r) => r?.pron)
    const avg = (f: (p: PronScore) => number) =>
      withPron.length ? Math.round(withPron.reduce((a, r) => a + f(r.pron!), 0) / withPron.length) : undefined
    const sessionId = (await db.sessions.add({
      mode,
      level: mode === 'instant' ? level : undefined,
      startedAt: Date.now(),
      endedAt: Date.now(),
      status: 'done',
      correctCount,
      total: items.length,
      avgAccuracy: avg((p) => p.accuracy),
      avgFluency: avg((p) => p.fluency),
      avgProsody: avg((p) => p.prosody),
    })) as number
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      const r = res[i] ?? { transcript: '', pron: null, timedOut: true }
      const correct = !!r.judgement?.correct
      await db.utterances.add({
        sessionId,
        order: i,
        ja: it.ja,
        answer: it.answer,
        questionId: it.questionId,
        reviewItemId: it.reviewItemId,
        timedOut: r.timedOut,
        transcript: r.transcript,
        corrected: r.judgement?.corrected || it.answer,
        correct,
        hasError: !correct,
        explanation: r.judgement?.feedback_ja ?? (r.judgeError ? `判定できませんでした: ${r.judgeError}` : ''),
        pron: r.pron ?? undefined,
      })
      if (mode === 'review' && it.reviewItemId !== undefined) {
        // 判定できなかった問題は次回に持ち越す
        if (r.judgement) await gradeReviewItem(it.reviewItemId, correct)
      } else if (!correct && r.judgement) {
        await addReviewItem({ key: `q-${it.questionId}`, ja: it.ja, answer: it.answer, source: 'instant' })
      }
    }
    if (mode === 'instant') {
      const p = await db.progress.get(level)
      await db.progress.put({ level, best: Math.max(p?.best ?? 0, correctCount), attempts: (p?.attempts ?? 0) + 1 })
    }
    navigate(`/drill-result/${sessionId}`, { replace: true })
  }

  const title = mode === 'instant' ? `瞬間英作文 Lv${level}` : '復習'
  const back = mode === 'instant' ? '/instant' : '/'

  if (phase === 'loading') return <div className="page"><Header title={title} back={back} /></div>

  if (!items.length)
    return (
      <div className="page">
        <Header title={title} back={back} />
        <p className="muted center">{mode === 'review' ? '今日の復習はありません。' : '問題がありません。'}</p>
      </div>
    )

  if (phase === 'start')
    return (
      <div className="page">
        <Header title={title} back={back} />
        {missing.length > 0 && <p className="warn">設定画面で {missing.join('・')} のキーを入力してください。</p>}
        {error && <p className="error">{error}</p>}
        <div className="start-box">
          <p>
            {items.length}問。日本語を見たら、マイクボタンを押している間に英語で言ってください。
            制限時間は{settings.timeLimit}秒です。
          </p>
          <button className="btn primary" disabled={missing.length > 0} onClick={begin}>
            スタート
          </button>
        </div>
      </div>
    )

  if (phase === 'saving')
    return (
      <div className="page">
        <Header title={title} back={null} />
        <Spinner text="判定しています…" />
      </div>
    )

  const item = items[idx]
  const r = results[idx]
  return (
    <div className="page drill">
      <Header title={title} back={back} />
      <div className="progress-bar">
        <div style={{ width: `${(idx / items.length) * 100}%` }} />
      </div>
      <div className="q-count">
        {idx + 1} / {items.length}
      </div>
      <div className="q-ja">{item.ja}</div>
      {phase === 'ask' && (
        <div className="countdown">
          <div className="countdown-bar" style={{ width: `${(remaining / (settings.timeLimit * 1000)) * 100}%` }} />
          <span>{Math.ceil(remaining / 1000)}</span>
        </div>
      )}
      {error && <p className="error small">{error}</p>}
      {phase === 'shown' && r && (
        <div className="answer-box">
          <div className="row">
            <span className="label">あなた</span>
            <span>
              {r.timedOut ? (
                <i className="muted">時間切れ</i>
              ) : r.judgement && !r.judgement.correct ? (
                <DiffText before={r.transcript} after={r.judgement.corrected} />
              ) : (
                r.transcript
              )}
            </span>
          </div>
          <div className="row">
            <span className="label">模範解答</span>
            <span className="model">
              <SpeakButton text={item.answer} /> {item.answer}
            </span>
          </div>
          {!r.judgement && !r.judgeError && <Spinner text="判定中…" />}
          {r.judgeError && <p className="error small">判定できませんでした: {r.judgeError}</p>}
          {r.judgement && (
            <div className={`verdict ${r.judgement.correct ? 'ok' : 'ng'}`}>
              {r.judgement.correct ? '⭕ 正解' : '❌ 不正解'}
              <div className="explain">{r.judgement.feedback_ja}</div>
            </div>
          )}
        </div>
      )}
      <div className="drill-bottom">
        {phase === 'shown' ? (
          <button className="btn primary big" onClick={next}>
            {idx + 1 < items.length ? '次へ' : '結果を見る'}
          </button>
        ) : (
          <>
            <HoldButton
              onStart={onPress}
              onEnd={onRelease}
              active={phase === 'recording'}
              disabled={phase === 'recognizing'}
            />
            {phase === 'ask' && (
              <button className="link-btn" onClick={timeout}>
                わからない（答えを見る）
              </button>
            )}
            {phase === 'recognizing' && <Spinner text="聞き取り中…" />}
          </>
        )}
      </div>
    </div>
  )
}
