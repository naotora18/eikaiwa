import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { IconRetry } from '../components/icons'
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
  attempt: number
  transcript: string
  pron: PronScore | null
  timedOut: boolean
  judgement?: Judgement
  judgeError?: string
}

type Phase = 'loading' | 'start' | 'ask' | 'recording' | 'recognizing' | 'shown' | 'saving'

// 模範解答どおりの文でも、お手本と比べた発音がこの点数未満なら「言えていない」とみなす
const MIN_SCRIPTED_ACCURACY = 50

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
  const attemptRef = useRef(0)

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

  /** attempt が違う（言い直し前の）結果は捨てる */
  const setResult = (i: number, patch: Partial<Result>, attempt?: number) => {
    if (attempt !== undefined && resultsRef.current[i]?.attempt !== attempt) return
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

  const judge = (i: number, attempt: number, transcript: string, pron: PronScore | null, pcm?: Int16Array) => {
    const item = items[i]
    const wordScores = pron?.words.map((w) => `${w.word}(${w.accuracy})`).join(' ')
    const p = (async () => {
      const scripted =
        pcm && pcm.length && sameSentence(transcript, item.answer)
          ? assessScripted(settings, pcm, item.answer).catch(() => null)
          : Promise.resolve(null)
      let judgement: Judgement | undefined
      let judgeError: string | undefined
      try {
        judgement = await judgeAnswer(settings, item.ja, item.answer, transcript, item.grammar, wordScores)
      } catch (e) {
        judgeError = (e as Error).message
      }
      // 模範解答と同じ文に聞こえたときは、模範解答をお手本にして発音を採点し直す
      const sp = await scripted
      if (sp) {
        if (judgement?.correct && sp.accuracy < MIN_SCRIPTED_ACCURACY) {
          judgement = {
            correct: false,
            corrected: item.answer,
            feedback_ja: `文は合っていますが、お手本と比べた発音が${sp.accuracy}点と低く、正しく言えていない可能性があります。赤い単語をはっきり発音しましょう。`,
          }
        }
        setResult(i, { pron: sp }, attempt)
      }
      setResult(i, judgement ? { judgement } : { judgeError }, attempt)
    })()
    pending.current.push(p)
  }

  const timeout = () => {
    const attempt = ++attemptRef.current
    setResult(idx, {
      attempt,
      transcript: '',
      pron: null,
      timedOut: true,
      judgement: { correct: false, corrected: '', feedback_ja: '時間切れでした。模範解答を声に出して練習しましょう。' },
      judgeError: undefined,
    })
    showAnswer(idx)
  }

  // 制限時間
  const remaining = phase === 'ask' ? Math.max(0, settings.timeLimit * 1000 - (now - askedAt)) : settings.timeLimit * 1000
  useEffect(() => {
    if (phase === 'ask' && askedAt && remaining === 0) timeout()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, phase])

  const onPress = () => {
    if (phase !== 'ask' || !recorder.current) return
    player.stop()
    recorder.current.begin()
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
    const attempt = ++attemptRef.current
    setResult(i, { attempt, transcript: r.text, pron: r.pron, timedOut: false, judgement: undefined, judgeError: undefined })
    judge(i, attempt, r.text, r.pron, r.pcm)
    showAnswer(i)
  }

  /** 聞き取りがおかしかったときに、同じ問題を言い直す */
  const retry = () => {
    setResult(idx, { attempt: ++attemptRef.current, transcript: '', pron: null, timedOut: true, judgement: undefined, judgeError: undefined })
    ask(idx)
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

  const title = mode === 'instant' ? `Lv${level}・${LEVELS.find((l) => l.level === level)?.grammar ?? ''}` : '復習'
  const back = mode === 'instant' ? '/instant' : '/'

  if (phase === 'loading')
    return (
      <div className="page">
        <Header title={title} back={back} close />
      </div>
    )

  if (!items.length)
    return (
      <div className="page">
        <Header title={title} back={back} close />
        <div className="empty">
          <div className="empty-icon">🎉</div>
          <p>{mode === 'review' ? '今日の復習はありません。' : '問題がありません。'}</p>
        </div>
      </div>
    )

  if (phase === 'start')
    return (
      <div className="page">
        <Header title={title} back={back} close />
        {missing.length > 0 && <p className="banner warn">設定画面で {missing.join('・')} のキーを入力してください。</p>}
        {error && <p className="banner error">{error}</p>}
        <div className="start-card">
          <div className="start-num">{items.length}</div>
          <div className="start-unit">問</div>
          <ul className="howto">
            <li>日本語が出たら、マイクボタンを押している間に英語で言う</li>
            <li>制限時間は {settings.timeLimit} 秒</li>
            <li>聞き取りがおかしいときは「言い直す」</li>
          </ul>
          <button className="btn primary big" disabled={missing.length > 0} onClick={begin}>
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
  const judging = r && !r.timedOut && !r.judgement && !r.judgeError
  return (
    <div className="page drill">
      <Header title={title} back={back} close />
      <div className="segments">
        {items.map((_, i) => {
          const ri = results[i]
          const cls = i === idx ? 'now' : ri?.judgement ? (ri.judgement.correct ? 'ok' : 'ng') : i < idx ? 'done' : ''
          return <span key={i} className={cls} />
        })}
      </div>
      <div className="q-card">
        <div className="q-meta">
          問題 {idx + 1} / {items.length}
        </div>
        <div className="q-ja">{item.ja}</div>
      </div>
      {error && <p className="banner error small">{error}</p>}
      {phase === 'shown' && r && (
        <div className={`answer-card ${r.judgement ? (r.judgement.correct ? 'is-ok' : 'is-ng') : ''}`}>
          {r.judgement && (
            <div className={`verdict ${r.judgement.correct ? 'ok' : 'ng'}`}>
              <span className="verdict-mark">{r.judgement.correct ? '◯' : '✕'}</span>
              {r.judgement.correct ? '正解' : '不正解'}
            </div>
          )}
          {judging && <Spinner text="判定中…" />}
          <div className="ans-row">
            <span className="tag">あなた</span>
            <span className="ans-text">
              {r.timedOut ? (
                <i className="muted">時間切れ</i>
              ) : r.judgement && !r.judgement.correct && r.judgement.corrected ? (
                <DiffText before={r.transcript} after={r.judgement.corrected} />
              ) : (
                r.transcript
              )}
            </span>
          </div>
          <div className="ans-row">
            <span className="tag good">模範解答</span>
            <span className="ans-text model">
              {item.answer} <SpeakButton text={item.answer} />
            </span>
          </div>
          {r.judgeError && <p className="banner error small">判定できませんでした: {r.judgeError}</p>}
          {r.judgement && <div className="explain">{r.judgement.feedback_ja}</div>}
        </div>
      )}
      <div className="drill-bottom">
        {phase === 'shown' ? (
          <div className="shown-actions">
            {!r?.timedOut && (
              <button className="btn ghost" onClick={retry}>
                <IconRetry size={18} /> 言い直す
              </button>
            )}
            <button className="btn primary grow" onClick={next}>
              {idx + 1 < items.length ? '次へ' : '結果を見る'}
            </button>
          </div>
        ) : (
          <>
            <HoldButton
              onStart={onPress}
              onEnd={onRelease}
              active={phase === 'recording'}
              disabled={phase === 'recognizing'}
              progress={phase === 'ask' ? remaining / (settings.timeLimit * 1000) : undefined}
              label={phase === 'recognizing' ? '聞き取り中…' : `残り ${Math.ceil(remaining / 1000)} 秒・押して話す`}
            />
            {phase === 'ask' && (
              <button className="link-btn" onClick={timeout}>
                わからない（答えを見る）
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
