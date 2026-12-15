import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useParams } from 'react-router-dom'
import { DiffText, Header, PronWords, Ring, SpeakButton } from '../components/ui'
import { db } from '../lib/db'
import { LEVELS, PASS_SCORE } from '../lib/questions'

export default function DrillResult() {
  const id = Number(useParams().id)
  const session = useLiveQuery(() => db.sessions.get(id), [id])
  const utts = useLiveQuery(() => db.utterances.where('sessionId').equals(id).sortBy('order'), [id])
  if (!session || !utts) return <div className="page"><Header title="結果" /></div>

  const isInstant = session.mode === 'instant'
  const passed = isInstant && (session.correctCount ?? 0) >= PASS_SCORE
  const hasNext = isInstant && LEVELS.some((l) => l.level === (session.level ?? 0) + 1)

  return (
    <div className="page">
      <Header title={isInstant ? `Lv${session.level} の結果` : '復習の結果'} back={isInstant ? '/instant' : '/'} close />
      <div className="result-head">
        <Ring value={session.correctCount ?? 0} max={session.total || 1} size={120} label={`${session.correctCount}/${session.total}`} />
        {isInstant && (
          <div className={`result-msg ${passed ? 'ok' : 'muted'}`}>
            {passed
              ? hasNext
                ? `合格！ Lv${(session.level ?? 0) + 1} が開きました`
                : '合格！ 全レベル達成です'
              : `${PASS_SCORE}問以上正解で次のレベルが開きます`}
          </div>
        )}
        {session.avgAccuracy !== undefined && (
          <div className="mini-scores">
            発音 正確さ {session.avgAccuracy}・流暢さ {session.avgFluency}・抑揚 {session.avgProsody}
          </div>
        )}
      </div>
      <div className="convo">
        {utts.map((u) => (
          <div key={u.id} className={`card ${u.correct ? '' : 'has-error'}`}>
            <div className="q-head">
              <span className={`mark ${u.correct ? 'ok' : 'ng'}`}>{u.correct ? '◯' : '✕'}</span> {u.ja}
            </div>
            <div className="ans-row">
              <span className="tag">あなた</span>
              <span>
                {u.timedOut ? (
                  <i className="muted">時間切れ</i>
                ) : !u.correct && u.corrected ? (
                  <DiffText before={u.transcript} after={u.corrected} />
                ) : (
                  u.transcript
                )}
              </span>
            </div>
            <div className="ans-row">
              <span className="tag good">模範解答</span>
              <span className="ans-text model">
                {u.answer} <SpeakButton text={u.answer ?? ''} />
              </span>
            </div>
            {u.explanation && <div className="explain">{u.explanation}</div>}
            {u.pron && (
              <>
                <PronWords words={u.pron.words} />
                <div className="mini-scores">
                  正確さ {u.pron.accuracy}・流暢さ {u.pron.fluency}・抑揚 {u.pron.prosody}
                  {u.pron.completeness !== undefined && `・完全さ ${u.pron.completeness}`}
                </div>
              </>
            )}
          </div>
        ))}
      </div>
      <div className="actions">
        {isInstant ? (
          <>
            <Link className="btn" to={`/drill/instant/${session.level}`} replace>
              もう一度
            </Link>
            {passed && hasNext && (
              <Link className="btn primary" to={`/drill/instant/${(session.level ?? 0) + 1}`} replace>
                次のレベルへ
              </Link>
            )}
          </>
        ) : (
          <Link className="btn primary" to="/">
            ホームへ
          </Link>
        )}
      </div>
    </div>
  )
}
