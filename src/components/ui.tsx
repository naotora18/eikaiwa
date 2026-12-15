import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { PronScore, WordScore } from '../lib/db'
import { wordDiff } from '../lib/diff'
import { loadSettings } from '../lib/settings'
import { speak } from '../lib/voice'

export function Header({ title, back = '/' }: { title: string; back?: string | null }) {
  return (
    <header className="header">
      {back !== null ? (
        <Link to={back} className="back" aria-label="戻る">
          ‹
        </Link>
      ) : (
        <span className="back" />
      )}
      <h1>{title}</h1>
      <span className="back" />
    </header>
  )
}

/** 長押ししている間だけ録音するボタン */
export function HoldButton({
  onStart,
  onEnd,
  disabled,
  active,
  label = '押している間 話す',
}: {
  onStart: () => void
  onEnd: () => void
  disabled?: boolean
  active?: boolean
  label?: string
}) {
  const pressed = useRef(false)
  const start = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || pressed.current) return
    e.preventDefault()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    pressed.current = true
    navigator.vibrate?.(20)
    onStart()
  }
  const end = () => {
    if (!pressed.current) return
    pressed.current = false
    onEnd()
  }
  return (
    <button
      className={`hold ${active ? 'hold-active' : ''}`}
      disabled={disabled}
      onPointerDown={start}
      onPointerUp={end}
      onPointerCancel={end}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="hold-icon">🎤</span>
      <span className="hold-label">{active ? '話しています…離すと送信' : label}</span>
    </button>
  )
}

export function DiffText({ before, after }: { before: string; after: string }) {
  const parts = wordDiff(before, after)
  return (
    <span className="diff">
      {parts.map((p, i) => (
        <span key={i} className={`d-${p.type}`}>
          {p.text}
          {i < parts.length - 1 ? ' ' : ''}
        </span>
      ))}
    </span>
  )
}

export function scoreClass(n: number) {
  return n >= 80 ? 'good' : n >= 60 ? 'mid' : 'bad'
}

export function PronWords({ words }: { words: WordScore[] }) {
  const [open, setOpen] = useState<number | null>(null)
  if (!words.length) return null
  const w = open !== null ? words[open] : null
  return (
    <div className="pron">
      <div className="pron-words">
        {words.map((w, i) => (
          <button
            key={i}
            className={`pw ${w.errorType === 'Omission' ? 'omit' : scoreClass(w.accuracy)} ${open === i ? 'sel' : ''}`}
            onClick={() => setOpen(open === i ? null : i)}
          >
            {w.word}
          </button>
        ))}
      </div>
      {w && (
        <div className="phonemes">
          <div>
            <b>{w.word}</b> {w.errorType === 'Omission' ? '（言い漏れ）' : `${w.accuracy}点`}
            {w.errorType === 'Mispronunciation' && ' ・発音ミス'}
          </div>
          <div className="ph-list">
            {w.phonemes.map((p, i) => (
              <span key={i} className={`ph ${scoreClass(p.accuracy)}`}>
                /{p.phoneme}/ <small>{p.accuracy}</small>
              </span>
            ))}
            {!w.phonemes.length && <small>音素の情報はありません</small>}
          </div>
        </div>
      )}
    </div>
  )
}

export function Scores({ pron, grammarErrors }: { pron?: PronScore | null; grammarErrors?: number }) {
  const items: [string, number | undefined][] = pron
    ? [
        ['正確さ', pron.accuracy],
        ['流暢さ', pron.fluency],
        ['抑揚', pron.prosody],
        ...(pron.completeness !== undefined ? ([['完全さ', pron.completeness]] as [string, number][]) : []),
      ]
    : []
  return (
    <div className="scores">
      {items.map(([k, v]) => (
        <div key={k} className={`score ${scoreClass(v ?? 0)}`}>
          <div className="score-v">{v ?? '-'}</div>
          <div className="score-k">{k}</div>
        </div>
      ))}
      {grammarErrors !== undefined && (
        <div className={`score ${grammarErrors === 0 ? 'good' : 'mid'}`}>
          <div className="score-v">{grammarErrors}</div>
          <div className="score-k">文法ミス</div>
        </div>
      )}
    </div>
  )
}

export function SpeakButton({ text }: { text: string }) {
  return (
    <button
      className="speak"
      aria-label="お手本を再生"
      onClick={(e) => {
        e.stopPropagation()
        speak(loadSettings(), text).catch((err) => alert(err.message))
      }}
    >
      🔊
    </button>
  )
}

export function useNow(interval = 250) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), interval)
    return () => clearInterval(t)
  }, [interval])
  return now
}

export function Spinner({ text }: { text: string }) {
  return (
    <div className="spinner">
      <span className="spin" /> {text}
    </div>
  )
}
