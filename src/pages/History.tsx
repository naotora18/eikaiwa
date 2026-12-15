import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { TabPage } from '../components/ui'
import { type Session, db } from '../lib/db'

function Trend({ sessions }: { sessions: Session[] }) {
  const pts = sessions
    .filter((s) => s.avgAccuracy !== undefined)
    .slice(0, 30)
    .reverse()
  if (pts.length < 2) return <p className="muted small">2回以上練習すると、発音スコアの推移が表示されます。</p>
  const w = 320
  const h = 100
  const x = (i: number) => 10 + (i * (w - 20)) / (pts.length - 1)
  const y = (v: number) => h - 10 - ((v - 0) * (h - 20)) / 100
  const line = (f: (s: Session) => number | undefined) =>
    pts.map((s, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(f(s) ?? 0).toFixed(1)}`).join(' ')
  return (
    <div className="trend">
      <svg viewBox={`0 0 ${w} ${h}`} width="100%">
        {[0, 50, 100].map((v) => (
          <line key={v} x1={10} x2={w - 10} y1={y(v)} y2={y(v)} className="grid" />
        ))}
        <path d={line((s) => s.avgAccuracy)} className="l-acc" />
        <path d={line((s) => s.avgFluency)} className="l-flu" />
        <path d={line((s) => s.avgProsody)} className="l-pro" />
      </svg>
      <div className="trend-legend">
        <span className="l-acc">● 正確さ</span>
        <span className="l-flu">● 流暢さ</span>
        <span className="l-pro">● 抑揚</span>
        <small>（直近30回）</small>
      </div>
    </div>
  )
}

const MODE_LABEL = { freetalk: 'フリートーク', instant: '瞬間英作文', review: '復習' }

export default function History() {
  const sessions = useLiveQuery(() => db.sessions.orderBy('startedAt').reverse().toArray(), [])
  return (
    <TabPage>
      <h1 className="page-title">履歴</h1>
      {sessions && <Trend sessions={sessions} />}
      {sessions && !sessions.length && <div className="empty"><div className="empty-icon">📈</div><p>まだ履歴がありません。</p></div>}
      <div className="history">
        {sessions?.map((s) => (
          <Link key={s.id} className="hist" to={s.mode === 'freetalk' ? `/talk/${s.id}` : `/drill-result/${s.id}`}>
            <div className={`hist-icon ${s.mode}`}>{s.mode === 'freetalk' ? '💬' : s.mode === 'instant' ? '⚡' : '🔁'}</div>
            <div className="hist-body">
              <div className="hist-mode">
                {MODE_LABEL[s.mode]}
                {s.mode === 'instant' && ` Lv${s.level}`}
                {s.topic && `・${s.topic}`}
              </div>
              <div className="muted small">{new Date(s.startedAt).toLocaleString('ja-JP')}</div>
            </div>
            <div className="hist-score">
              {s.mode === 'freetalk'
                ? s.status === 'done'
                  ? `文法ミス ${s.grammarErrors}・発音 ${s.avgAccuracy ?? '-'}`
                  : '未添削'
                : `${s.correctCount}/${s.total}`}
            </div>
          </Link>
        ))}
      </div>
    </TabPage>
  )
}
