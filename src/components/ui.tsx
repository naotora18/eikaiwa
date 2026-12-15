import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { mic } from '../lib/audio'
import type { PronScore, WordScore } from '../lib/db'
import { wordDiff } from '../lib/diff'
import { loadSettings } from '../lib/settings'
import { speak } from '../lib/voice'
import { IconBack, IconBolt, IconChart, IconClose, IconGear, IconHome, IconMic, IconSpeaker } from './icons'

export function Header({
  title,
  back = '/',
  close,
  right,
}: {
  title: string
  back?: string | null
  close?: boolean
  right?: React.ReactNode
}) {
  const navigate = useNavigate()
  return (
    <header className="topbar">
      {back !== null ? (
        <button className="icon-btn" aria-label="戻る" onClick={() => navigate(back)}>
          {close ? <IconClose /> : <IconBack />}
        </button>
      ) : (
        <span className="icon-btn" />
      )}
      <h1>{title}</h1>
      <span className="icon-btn">{right}</span>
    </header>
  )
}

export function TabBar() {
  const tabs = [
    { to: '/', label: 'ホーム', icon: <IconHome /> },
    { to: '/instant', label: '英作文', icon: <IconBolt /> },
    { to: '/history', label: '履歴', icon: <IconChart /> },
    { to: '/settings', label: '設定', icon: <IconGear /> },
  ]
  return (
    <nav className="tabbar">
      {tabs.map((t) => (
        <NavLink key={t.to} to={t.to} end className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
          {t.icon}
          <span>{t.label}</span>
        </NavLink>
      ))}
    </nav>
  )
}

/** 下部タブ付きの画面 */
export function TabPage({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <>
      <div className={`page with-tabs ${className}`}>{children}</div>
      <TabBar />
    </>
  )
}

/** 長押ししている間だけ録音するボタン。progress（0〜1）を渡すと周りに残り時間の輪を描く */
export function HoldButton({
  onStart,
  onEnd,
  disabled,
  active,
  label = '押している間 話す',
  progress,
}: {
  onStart: () => void
  onEnd: () => void
  disabled?: boolean
  active?: boolean
  label?: string
  progress?: number
}) {
  const pressed = useRef(false)
  const ringRef = useRef<HTMLDivElement>(null)

  // 声の大きさに合わせて波紋を動かす
  useEffect(() => {
    if (!active) return
    let raf = 0
    let smooth = 0
    const tick = () => {
      smooth = smooth * 0.7 + mic.level * 0.3
      ringRef.current?.style.setProperty('--lv', String(smooth))
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [active])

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
  const R = 58
  const C = 2 * Math.PI * R
  return (
    <div className="hold-wrap">
      <div className={`hold-ring ${active ? 'on' : ''}`} ref={ringRef}>
        {progress !== undefined && !active && (
          <svg className="countdown-ring" viewBox="0 0 128 128">
            <circle cx="64" cy="64" r={R} className="track" />
            <circle
              cx="64"
              cy="64"
              r={R}
              className={`bar ${progress < 0.3 ? 'low' : ''}`}
              strokeDasharray={C}
              strokeDashoffset={C * (1 - progress)}
            />
          </svg>
        )}
        <button
          className={`hold ${active ? 'hold-active' : ''}`}
          disabled={disabled}
          onPointerDown={start}
          onPointerUp={end}
          onPointerCancel={end}
          onContextMenu={(e) => e.preventDefault()}
          aria-label={label}
        >
          <IconMic size={38} />
        </button>
      </div>
      <div className="hold-label">{active ? '話しています… 指を離すと送信' : label}</div>
    </div>
  )
}

export function DiffText({ before, after }: { before: string; after: string }) {
  const parts = wordDiff(before, after)
  return (
    <span className="diff">
      {parts.map((p, i) => (
        <span key={i}>
          <span className={`d-${p.type}`}>{p.text}</span>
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
      <div className="pron-title">発音（単語をタップで詳細）</div>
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

export function Ring({ value, max = 100, size = 64, label, sub }: { value: number; max?: number; size?: number; label?: string; sub?: string }) {
  const r = 26
  const c = 2 * Math.PI * r
  const ratio = Math.max(0, Math.min(1, value / max))
  const cls = max === 100 ? scoreClass(value) : ratio >= 0.8 ? 'good' : ratio >= 0.6 ? 'mid' : 'bad'
  return (
    <div className={`ring ${cls}`} style={{ width: size }}>
      <svg viewBox="0 0 64 64" width={size} height={size}>
        <circle cx="32" cy="32" r={r} className="track" />
        <circle cx="32" cy="32" r={r} className="bar" strokeDasharray={c} strokeDashoffset={c * (1 - ratio)} />
        <text x="32" y="33" textAnchor="middle" dominantBaseline="middle" className="ring-v">
          {label ?? value}
        </text>
      </svg>
      {sub && <div className="ring-k">{sub}</div>}
    </div>
  )
}

export function Scores({ pron, grammarErrors }: { pron?: PronScore | null; grammarErrors?: number }) {
  return (
    <div className="scores">
      {pron && (
        <>
          <Ring value={pron.accuracy} sub="正確さ" />
          <Ring value={pron.fluency} sub="流暢さ" />
          {pron.prosody > 0 && <Ring value={pron.prosody} sub="抑揚" />}
          {pron.completeness !== undefined && <Ring value={pron.completeness} sub="完全さ" />}
        </>
      )}
      {grammarErrors !== undefined && (
        <div className={`ring ${grammarErrors === 0 ? 'good' : 'mid'}`} style={{ width: 64 }}>
          <div className="ring-num">{grammarErrors}</div>
          <div className="ring-k">文法ミス</div>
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
      <IconSpeaker size={18} />
    </button>
  )
}

export function useNow(interval = 250) {
  const [now, setNow] = useState(() => Date.now())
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

export function Empty({ text, to, action }: { text: string; to?: string; action?: string }) {
  return (
    <div className="empty">
      <p>{text}</p>
      {to && action && (
        <Link className="btn primary" to={to}>
          {action}
        </Link>
      )}
    </div>
  )
}
