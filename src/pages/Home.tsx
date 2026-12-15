import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { db, endOfToday } from '../lib/db'
import { LEVELS } from '../lib/questions'
import { loadSettings, missingKeys } from '../lib/settings'
import { useUnlocked } from './Levels'

export default function Home() {
  const due = useLiveQuery(() => db.reviewItems.where('nextDue').belowOrEqual(endOfToday()).count(), [])
  const total = useLiveQuery(() => db.reviewItems.count(), [])
  const { current } = useUnlocked()
  const missing = missingKeys(loadSettings())
  const grammar = LEVELS.find((l) => l.level === current)?.grammar

  return (
    <div className="page home">
      <h1 className="app-title">英会話</h1>
      {missing.length > 0 && (
        <Link to="/settings" className="warn block">
          ⚙️ 最初に設定画面で {missing.join('・')} のキーを入力してください →
        </Link>
      )}
      <Link to="/talk" className="mode-card talk-card">
        <div className="mode-icon">💬</div>
        <div>
          <div className="mode-title">フリートーク</div>
          <div className="mode-sub">AIと日常会話（最大10分）、終了後に添削</div>
        </div>
      </Link>
      <Link to="/instant" className="mode-card">
        <div className="mode-icon">⚡</div>
        <div>
          <div className="mode-title">瞬間英作文</div>
          <div className="mode-sub">
            現在 Lv{current}（{grammar}）
          </div>
        </div>
      </Link>
      <Link to="/drill/review" className="mode-card">
        <div className="mode-icon">🔁</div>
        <div>
          <div className="mode-title">復習</div>
          <div className="mode-sub">
            今日の復習 <b>{due ?? 0}問</b>（リスト全体 {total ?? 0}問）
          </div>
        </div>
      </Link>
      <div className="home-links">
        <Link to="/history">📈 履歴</Link>
        <Link to="/settings">⚙️ 設定</Link>
      </div>
    </div>
  )
}
