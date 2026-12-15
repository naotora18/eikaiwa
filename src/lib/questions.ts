import data from '../data/questions.json'

export interface Question {
  id: string
  ja: string
  en: string
}

export interface Level {
  level: number
  grammar: string
  questions: Question[]
}

export const LEVELS = data as Level[]
export const QUESTIONS_PER_DRILL = 10
export const PASS_SCORE = 8

export function pickQuestions(level: number, n = QUESTIONS_PER_DRILL) {
  const l = LEVELS.find((x) => x.level === level)
  if (!l) return []
  const arr = [...l.questions]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr.slice(0, n)
}
