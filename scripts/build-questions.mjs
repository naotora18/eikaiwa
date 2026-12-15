// data/questions-*.txt から src/data/questions.json を作る
// 書式: "# レベル|文法の主題" の行のあとに "日本語|英語" を並べる
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = new URL('../data/', import.meta.url).pathname
const levels = []
for (const f of readdirSync(dir).filter((f) => /^questions-.*\.txt$/.test(f)).sort()) {
  let cur = null
  for (const raw of readFileSync(join(dir, f), 'utf8').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('#')) {
      const [lv, grammar] = line.slice(1).split('|').map((s) => s.trim())
      cur = { level: Number(lv), grammar, questions: [] }
      levels.push(cur)
      continue
    }
    const [ja, en] = line.split('|').map((s) => s.trim())
    if (!ja || !en) throw new Error(`${f}: 書式エラー: ${line}`)
    cur.questions.push({ id: `${cur.level}-${cur.questions.length + 1}`, ja, en })
  }
}
levels.sort((a, b) => a.level - b.level)
for (const l of levels) console.log(`Lv${l.level} ${l.grammar}: ${l.questions.length}問`)
writeFileSync(new URL('../src/data/questions.json', import.meta.url), JSON.stringify(levels, null, 1))
