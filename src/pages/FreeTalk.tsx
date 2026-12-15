import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Header, HoldButton, useNow } from '../components/ui'
import { player } from '../lib/audio'
import { synthesize } from '../lib/azure'
import { type ChatMessage, type PronScore, db } from '../lib/db'
import { type GeminiMessage, streamChat } from '../lib/gemini'
import { OPENING_PROMPT, TOPICS, freeTalkSystem } from '../lib/prompts'
import { loadSettings, missingKeys } from '../lib/settings'
import { Recorder } from '../lib/voice'

const MAX_MS = 10 * 60 * 1000

interface Turn {
  role: 'ai' | 'me'
  text: string
  pron?: PronScore | null
}

type Status = 'idle' | 'thinking' | 'speaking' | 'recording' | 'recognizing'

export default function FreeTalk() {
  const navigate = useNavigate()
  const [settings] = useState(loadSettings)
  const [topic, setTopic] = useState<(typeof TOPICS)[number] | null>(null)
  const [turns, setTurns] = useState<Turn[]>([])
  const [status, setStatus] = useState<Status>('idle')
  const [error, setError] = useState('')
  const [latency, setLatency] = useState<number | null>(null)
  const [startedAt, setStartedAt] = useState(0)
  const now = useNow(500)

  const recorder = useRef<Recorder | null>(null)
  const turnsRef = useRef<Turn[]>([])
  const abortRef = useRef<AbortController | null>(null)
  const endingRef = useRef(false)
  const pendingEnd = useRef(false)
  const listRef = useRef<HTMLDivElement>(null)

  const missing = missingKeys(settings)

  const updateTurns = (t: Turn[]) => {
    turnsRef.current = t
    setTurns(t)
  }

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [turns, status])

  useEffect(
    () => () => {
      abortRef.current?.abort()
      player.stop()
      recorder.current?.close()
    },
    [],
  )

  const history = (): GeminiMessage[] => {
    const out: GeminiMessage[] = [OPENING_PROMPT]
    for (const t of turnsRef.current) {
      if (!t.text) continue
      const role = t.role === 'ai' ? 'model' : 'user'
      const last = out[out.length - 1]
      if (last.role === role) last.text += ' ' + t.text
      else out.push({ role, text: t.text })
    }
    return out
  }

  const aiTurn = async (releasedAt?: number) => {
    if (!topic) return
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setStatus('thinking')
    const idx = turnsRef.current.length
    updateTurns([...turnsRef.current, { role: 'ai', text: '' }])
    let shown = ''
    if (releasedAt) {
      player.onStart = () => setLatency((Date.now() - releasedAt) / 1000)
    }
    try {
      await streamChat(
        settings,
        freeTalkSystem(topic.en),
        history(),
        (sentence) => {
          if (ctrl.signal.aborted) return
          shown = shown ? `${shown} ${sentence}` : sentence
          const t = [...turnsRef.current]
          t[idx] = { role: 'ai', text: shown }
          updateTurns(t)
          setStatus('speaking')
          player.enqueue(synthesize(settings, sentence))
        },
        ctrl.signal,
      )
      if (ctrl.signal.aborted) return
      await player.whenIdle()
      if (ctrl.signal.aborted) return
      setStatus('idle')
    } catch (e) {
      if (ctrl.signal.aborted) return
      setError((e as Error).message)
      setStatus('idle')
      // 返事が空なら吹き出しを消す
      if (!shown) updateTurns(turnsRef.current.filter((_, i) => i !== idx))
    }
  }

  const start = async (t: (typeof TOPICS)[number]) => {
    setError('')
    setTopic(t)
    try {
      recorder.current = new Recorder(settings)
      await recorder.current.open()
    } catch (e) {
      setTopic(null)
      setError('マイクを使えませんでした。iPhoneの設定でSafariのマイクを許可してください。(' + (e as Error).message + ')')
      return
    }
    setStartedAt(Date.now())
  }

  // 話題が決まったらAIから話し始める
  useEffect(() => {
    if (topic && startedAt && turnsRef.current.length === 0) void aiTurn()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic, startedAt])

  const onPress = () => {
    if (!recorder.current || endingRef.current) return
    // AIが話している途中でも割り込める
    abortRef.current?.abort()
    player.stop()
    // 空のAI吹き出しは消す
    updateTurns(turnsRef.current.filter((t) => t.text))
    setError('')
    recorder.current.begin()
    setStatus('recording')
  }

  const onRelease = async () => {
    if (!recorder.current?.recording) return
    const releasedAt = Date.now()
    setStatus('recognizing')
    const r = await recorder.current.end()
    if (endingRef.current) return
    if (!r.text) {
      setError(r.error ? `音声認識エラー: ${r.error}` : '聞き取れませんでした。もう一度話してください。')
      setStatus('idle')
      if (pendingEnd.current) void finish()
      return
    }
    updateTurns([...turnsRef.current, { role: 'me', text: r.text, pron: r.pron }])
    if (pendingEnd.current) {
      void finish()
      return
    }
    void aiTurn(releasedAt)
  }

  const finish = async () => {
    if (endingRef.current) return
    endingRef.current = true
    abortRef.current?.abort()
    player.stop()
    recorder.current?.close()
    const t = turnsRef.current.filter((x) => x.text)
    const mine = t.filter((x) => x.role === 'me')
    if (!mine.length) {
      navigate('/', { replace: true })
      return
    }
    const sessionId = (await db.sessions.add({
      mode: 'freetalk',
      startedAt,
      endedAt: Date.now(),
      topic: topic?.label,
      status: 'pending',
    })) as number
    const messages: ChatMessage[] = []
    let order = 0
    for (const x of t) {
      if (x.role === 'me') {
        const utteranceId = await db.utterances.add({ sessionId, order: order++, transcript: x.text, pron: x.pron ?? undefined })
        messages.push({ role: 'me', text: x.text, utteranceId })
      } else {
        messages.push({ role: 'ai', text: x.text })
      }
    }
    await db.sessions.update(sessionId, { messages })
    navigate(`/talk/${sessionId}`, { replace: true })
  }

  const remaining = startedAt ? Math.max(0, MAX_MS - (now - startedAt)) : MAX_MS
  useEffect(() => {
    if (startedAt && remaining === 0 && !endingRef.current) {
      if (status === 'recording' || status === 'recognizing') pendingEnd.current = true
      else void finish()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining])

  if (!topic || !startedAt) {
    return (
      <div className="page">
        <Header title="フリートーク" />
        {missing.length > 0 && <p className="banner warn">設定画面で {missing.join('・')} のキーを入力してください。</p>}
        {error && <p className="banner error">{error}</p>}
        <div className="partner">
          <div className="avatar big">A</div>
          <div>
            <div className="partner-name">Andrew</div>
            <div className="partner-sub">アメリカ出身・30代。気軽な日常会話の相手です</div>
          </div>
        </div>
        <h2 className="section-title">話題を選ぶ</h2>
        <div className="topic-grid">
          {TOPICS.map((t) => (
            <button key={t.id} className="topic" disabled={missing.length > 0 || !!topic} onClick={() => start(t)}>
              <span className="topic-emoji">{t.emoji}</span>
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        <p className="note">最大10分。マイクボタンを押している間だけ録音されます。終了すると、あなたの発言を添削します。</p>
      </div>
    )
  }

  const mm = Math.floor(remaining / 60000)
  const ss = Math.floor((remaining % 60000) / 1000)
  const statusText: Record<Status, string> = {
    idle: 'あなたの番です・押して話す',
    thinking: 'Andrew が考えています…',
    speaking: 'Andrew が話しています（押すと割り込めます）',
    recording: '録音中…',
    recognizing: '聞き取り中…',
  }

  return (
    <div className="page talk">
      <header className="talk-head">
        <div className="avatar">A</div>
        <div className="talk-title">
          <div className="partner-name">Andrew</div>
          <div className="partner-sub">
            {topic.emoji} {topic.label}
          </div>
        </div>
        <span className={`timer ${remaining < 60000 ? 'low' : ''}`}>
          {mm}:{String(ss).padStart(2, '0')}
        </span>
        <button className="end" onClick={finish}>
          終了
        </button>
      </header>
      <div className="chat" ref={listRef}>
        {turns
          .filter((t) => t.text)
          .map((t, i) => (
            <div key={i} className={`msg ${t.role}`}>
              {t.role === 'ai' && <div className="avatar small">A</div>}
              <div className={`bubble ${t.role}`}>{t.text}</div>
            </div>
          ))}
        {status === 'thinking' && (
          <div className="msg ai">
            <div className="avatar small">A</div>
            <div className="bubble ai typing">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
      </div>
      <div className="talk-bottom">
        {error && <p className="banner error small">{error}</p>}
        {latency !== null && <div className="latency">前回の応答 {latency.toFixed(1)} 秒</div>}
        <HoldButton
          onStart={onPress}
          onEnd={onRelease}
          active={status === 'recording'}
          disabled={status === 'recognizing'}
          label={statusText[status]}
        />
      </div>
    </div>
  )
}
