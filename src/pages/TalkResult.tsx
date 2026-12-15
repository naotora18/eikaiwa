import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { DiffText, Header, PronWords, Scores, SpeakButton, Spinner } from '../components/ui'
import { type Utterance, addReviewItem, db } from '../lib/db'
import { correctConversation } from '../lib/prompts'
import { loadSettings } from '../lib/settings'

export async function runCorrection(sessionId: number) {
  const s = loadSettings()
  const session = await db.sessions.get(sessionId)
  if (!session?.messages) return
  const utts = await db.utterances.where('sessionId').equals(sessionId).toArray()
  const byId = new Map(utts.map((u) => [u.id!, u]))
  const transcript = session.messages.map((m) => ({
    role: m.role,
    text: m.text,
    index: m.utteranceId !== undefined ? byId.get(m.utteranceId)?.order : undefined,
  }))
  const items = await correctConversation(s, transcript)
  let grammarErrors = 0
  for (const u of utts) {
    const c = items.find((x) => x.index === u.order)
    if (!c) continue
    const hasError = c.has_error && c.corrected.trim() !== ''
    if (hasError) grammarErrors++
    await db.utterances.update(u.id!, {
      corrected: c.corrected || u.transcript,
      hasError,
      explanation: c.explanation_ja,
      translationJa: c.translation_ja,
    })
    if (hasError) {
      await addReviewItem({
        key: `ft-${u.id}`,
        ja: c.translation_ja,
        answer: c.corrected,
        source: 'freetalk',
        utteranceId: u.id,
      })
    }
  }
  const withPron = utts.filter((u) => u.pron)
  const avg = (f: (u: Utterance) => number) =>
    withPron.length ? Math.round(withPron.reduce((a, u) => a + f(u), 0) / withPron.length) : undefined
  await db.sessions.update(sessionId, {
    status: 'done',
    grammarErrors,
    total: utts.length,
    avgAccuracy: avg((u) => u.pron!.accuracy),
    avgFluency: avg((u) => u.pron!.fluency),
    avgProsody: avg((u) => u.pron!.prosody),
  })
}

export default function TalkResult() {
  const id = Number(useParams().id)
  const session = useLiveQuery(() => db.sessions.get(id), [id])
  const utts = useLiveQuery(() => db.utterances.where('sessionId').equals(id).toArray(), [id])
  const reviewKeys = useLiveQuery(async () => new Set((await db.reviewItems.toArray()).map((r) => r.key)), [])
  const [error, setError] = useState('')
  const running = useRef(false)

  const correct = async () => {
    if (running.current) return
    running.current = true
    setError('')
    try {
      await runCorrection(id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      running.current = false
    }
  }

  useEffect(() => {
    if (session && session.status !== 'done') void correct()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.status])

  if (!session || !utts) return <div className="page"><Header title="添削結果" /></div>
  const uttById = new Map(utts.map((u) => [u.id!, u]))
  const overall = session.avgAccuracy !== undefined
    ? { accuracy: session.avgAccuracy, fluency: session.avgFluency ?? 0, prosody: session.avgProsody ?? 0, pron: 0, words: [] }
    : null

  const toggleReview = async (u: Utterance) => {
    const key = `ft-${u.id}`
    const existing = await db.reviewItems.where('key').equals(key).first()
    if (existing) await db.reviewItems.delete(existing.id!)
    else
      await addReviewItem({ key, ja: u.translationJa ?? '', answer: u.corrected ?? u.transcript, source: 'freetalk', utteranceId: u.id })
  }

  return (
    <div className="page">
      <Header title="添削結果" back="/" close />
      <p className="sub-head">
        {new Date(session.startedAt).toLocaleString('ja-JP')}・{session.topic}
      </p>
      {session.status === 'done' && <Scores pron={overall} grammarErrors={session.grammarErrors} />}
      {session.status !== 'done' && !error && <Spinner text="添削しています…" />}
      {error && (
        <div className="banner error">
          添削に失敗しました: {error}
          <button className="btn small" onClick={correct}>
            もう一度
          </button>
        </div>
      )}
      <div className="legend">
        <span className="d-del">間違い</span> <span className="d-add">修正</span>
        <span className="pw good">80+</span>
        <span className="pw mid">60-79</span>
        <span className="pw bad">〜59</span>
      </div>
      <div className="convo">
        {(session.messages ?? []).map((m, i) => {
          if (m.role === 'ai')
            return (
              <div key={i} className="msg ai">
                <div className="avatar small">A</div>
                <div className="bubble ai">{m.text}</div>
              </div>
            )
          const u = m.utteranceId !== undefined ? uttById.get(m.utteranceId) : undefined
          if (!u) return null
          const inReview = reviewKeys?.has(`ft-${u.id}`)
          return (
            <div key={i} className={`card mine ${u.hasError ? 'has-error' : ''}`}>
              <div className="tag">あなた</div>
              <div className="said">
                {u.hasError && u.corrected ? <DiffText before={u.transcript} after={u.corrected} /> : u.transcript}
              </div>
              {u.hasError && u.corrected && (
                <div className="fixed">
                  <SpeakButton text={u.corrected} />
                  <span>{u.corrected}</span>
                </div>
              )}
              {u.explanation && <div className="explain">{u.explanation}</div>}
              {session.status === 'done' && !u.hasError && <div className="ok-chip">文法OK</div>}
              {u.pron && (
                <>
                  <PronWords words={u.pron.words} />
                  <div className="mini-scores">
                    正確さ {u.pron.accuracy}・流暢さ {u.pron.fluency}・抑揚 {u.pron.prosody}
                  </div>
                </>
              )}
              {session.status === 'done' && u.corrected && (
                <button className="link-btn" onClick={() => toggleReview(u)}>
                  {inReview ? '復習リストから外す' : '復習リストに入れる'}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
