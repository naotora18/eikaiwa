export type Accent = 'en-US' | 'en-GB'

export interface Settings {
  azureKey: string
  azureRegion: string
  geminiKey: string
  chatModel: string
  judgeModel: string
  accent: Accent
  timeLimit: number
  autoPlayAnswer: boolean
}

const KEY = 'eikaiwa.settings'

export const defaultSettings: Settings = {
  azureKey: '',
  azureRegion: 'japaneast',
  geminiKey: '',
  chatModel: 'gemini-flash-lite-latest',
  judgeModel: 'gemini-flash-latest',
  accent: 'en-US',
  timeLimit: 8,
  autoPlayAnswer: true,
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...defaultSettings }
    return { ...defaultSettings, ...JSON.parse(raw) }
  } catch {
    return { ...defaultSettings }
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s))
}

export function voiceFor(accent: Accent) {
  // アメリカ英語の男性の声（設計書どおり）。英国英語を選んだ場合は英国の男性の声。
  return accent === 'en-GB' ? 'en-GB-RyanNeural' : 'en-US-AndrewNeural'
}

export function missingKeys(s: Settings): string[] {
  const out: string[] = []
  if (!s.azureKey || !s.azureRegion) out.push('Azure Speech')
  if (!s.geminiKey) out.push('Gemini')
  return out
}
