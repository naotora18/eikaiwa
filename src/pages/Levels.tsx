import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { IconLock } from '../components/icons'
import { Ring, TabPage } from '../components/ui'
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
  const { best, unlocked, current } = useUnlocked()
  return (
    <TabPage>
      <h1 className="page-title">瞬間英作文</h1>
      <p className="lead">
        日本語を見て、すぐ英語で言う練習です。1レベル{QUESTIONS_PER_DRILL}問、{PASS_SCORE}問以上正解で次のレベルが開きます。
      </p>
      <div className="levels">
        {LEVELS.map((l) => {
          const open = unlocked(l.level)
          const b = best.get(l.level)
          const inner = (
            <>
              <div className="lv-badge">{open ? l.level : <IconLock size={18} />}</div>
              <div className="lv-body">
                <div className="lv-title">{l.grammar}</div>
                <div className="lv-ex">{l.questions[0].ja}</div>
              </div>
              {b !== undefined ? (
                <Ring value={b} max={QUESTIONS_PER_DRILL} size={44} label={`${b}`} />
              ) : (
                open && <span className="lv-new">挑戦</span>
              )}
            </>
          )
          return open ? (
            <Link key={l.level} to={`/drill/instant/${l.level}`} className={`level ${l.level === current ? 'current' : ''}`}>
              {inner}
            </Link>
          ) : (
            <div key={l.level} className="level locked">
              {inner}
            </div>
          )
        })}
      </div>
    </TabPage>
  )
}
