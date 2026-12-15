import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { registerSW } from 'virtual:pwa-register'

// 新しい版が公開されたら自動で読み込み直す
registerSW({ immediate: true })

createRoot(document.getElementById('root')!).render(<App />)
