import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { IconBolt, IconChat, IconChevron, IconFlame, IconGear, IconRepeat } from '../components/icons'
import { TabPage } from '../components/ui'
import { db, endOfToday } from '../lib/db'
import { LEVELS, PASS_SCORE, QUESTIONS_PER_DRILL } from '../lib/questions'
import { loadSettings, missingKeys } from '../lib/settings'
import { useUnlocked } from './Levels'

const dayKey = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function streakOf(times: number[]) {
  const days = new Set(times.map(dayKey))
  let n = 0
  const d = new Date()
  // 今日まだ練習していなくても、昨日まで続いていれば連続として数える
  if (!days.has(dayKey(d.getTime()))) d.setDate(d.getDate() - 1)
  while (days.has(dayKey(d.getTime()))) {
    n++
    d.setDate(d.getDate() - 1)
  }
  return n
}

export default function Home() {
  const due = useLiveQuery(() => db.reviewItems.where('nextDue').belowOrEqual(endOfToday()).count(), [])
  const sessions = useLiveQuery(() => db.sessions.toArray(), [])
  const { current, best } = useUnlocked()
  const missing = missingKeys(loadSettings())
  const level = LEVELS.find((l) => l.level === current)
  const today = dayKey(Date.now())
  const todayCount = (sessions ?? []).filter((s) => dayKey(s.startedAt) === today).length
  const streak = streakOf((sessions ?? []).map((s) => s.startedAt))
  const recent = (sessions ?? []).filter((s) => s.avgAccuracy !== undefined).sort((a, b) => b.startedAt - a.startedAt).slice(0, 7)
  const avg = recent.length ? Math.round(recent.reduce((a, s) => a + (s.avgAccuracy ?? 0), 0) / recent.length) : null
  const hour = new Date().getHours()
  const greet = hour < 11 ? 'おはようございます' : hour < 18 ? 'こんにちは' : 'こんばんは'
  const lvBest = best.get(current) ?? 0

  return (
    <TabPage className="home">
      <div className="home-head">
        <div>
          <div className="greet">{greet}</div>
          <h1 className="app-title">今日も英語を話そう</h1>
        </div>
        <Link to="/settings" className="icon-btn round" aria-label="設定">
          <IconGear />
        </Link>
      </div>

      {missing.length > 0 && (
        <Link to="/settings" className="banner warn">
          最初に設定で {missing.join('・')} のキーを入力してください
          <IconChevron size={18} />
        </Link>
      )}

      <div className="stats">
        <div className="stat">
          <div className="stat-v">
            <IconFlame size={18} className="flame" /> {streak}
            <small>日</small>
          </div>
          <div className="stat-k">連続</div>
        </div>
        <div className="stat">
          <div className="stat-v">
            {todayCount}
            <small>回</small>
          </div>
          <div className="stat-k">今日の練習</div>
        </div>
        <div className="stat">
          <div className="stat-v">{avg ?? '–'}</div>
          <div className="stat-k">発音（直近）</div>
        </div>
      </div>

      <Link to="/talk" className="hero">
        <div className="hero-icon">
          <IconChat size={28} />
        </div>
        <div className="hero-title">フリートーク</div>
        <div className="hero-sub">Andrew と日常会話。終わったら発言を添削します</div>
        <div className="hero-cta">会話を始める</div>
      </Link>

      <div className="tiles">
        <Link to="/instant" className="tile">
          <div className="tile-icon bolt">
            <IconBolt />
          </div>
          <div className="tile-title">瞬間英作文</div>
          <div className="tile-sub">
            Lv{current}・{level?.grammar}
          </div>
          <div className="meter">
            <div style={{ width: `${(Math.min(lvBest, QUESTIONS_PER_DRILL) / QUESTIONS_PER_DRILL) * 100}%` }} />
            <span className="meter-pass" style={{ left: `${(PASS_SCORE / QUESTIONS_PER_DRILL) * 100}%` }} />
          </div>
        </Link>
        <Link to="/drill/review" className="tile">
          <div className="tile-icon repeat">
            <IconRepeat />
          </div>
          <div className="tile-title">復習</div>
          <div className="tile-sub">今日の復習</div>
          <div className="tile-big">
            {due ?? 0}
            <small>問</small>
          </div>
        </Link>
      </div>
    </TabPage>
  )
}
