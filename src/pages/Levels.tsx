import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { Header } from '../components/ui'
import { db } from '../lib/db'
import { LEVELS, PASS_SCORE, QUESTIONS_PER_DRILL } from '../lib/questions'

export function useUnlocked() {
  const progress = useLiveQuery(() => db.progress.toArray(), [])
  const best = new Map((progress ?? []).map((p) => [p.level, p.best]))
  const unlocked = (level: number) => level === 1 || (best.get(level - 1) ?? 0) >= PASS_SCORE
  const current = LEVELS.reduce((cur, l) => (unlocked(l.level) ? l.level : cur), 1)
  return { best, unlocked, current, loaded: !!progress }
}

export default function Levels() {
  const { best, unlocked } = useUnlocked()
  return (
    <div className="page">
      <Header title="瞬間英作文" />
      <p className="muted">
        1レベル{QUESTIONS_PER_DRILL}問。{PASS_SCORE}問以上正解で次のレベルが開きます。
      </p>
      <div className="levels">
        {LEVELS.map((l) => {
          const open = unlocked(l.level)
          const b = best.get(l.level)
          const inner = (
            <>
              <div className="lv-num">{open ? `Lv${l.level}` : '🔒'}</div>
              <div className="lv-body">
                <div className="lv-title">{l.grammar}</div>
                <div className="lv-ex">例: {l.questions[0].ja}</div>
              </div>
              <div className={`lv-best ${b !== undefined && b >= PASS_SCORE ? 'pass' : ''}`}>
                {b !== undefined ? `${b}/${QUESTIONS_PER_DRILL}` : ''}
              </div>
            </>
          )
          return open ? (
            <Link key={l.level} to={`/drill/instant/${l.level}`} className="level">
              {inner}
            </Link>
          ) : (
            <div key={l.level} className="level locked">
              {inner}
            </div>
          )
        })}
      </div>
    </div>
  )
}
