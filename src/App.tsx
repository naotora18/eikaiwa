import { HashRouter, Route, Routes } from 'react-router-dom'
import Drill from './pages/Drill'
import DrillResult from './pages/DrillResult'
import FreeTalk from './pages/FreeTalk'
import History from './pages/History'
import Home from './pages/Home'
import Levels from './pages/Levels'
import Settings from './pages/Settings'
import TalkResult from './pages/TalkResult'

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/talk" element={<FreeTalk />} />
        <Route path="/talk/:id" element={<TalkResult />} />
        <Route path="/instant" element={<Levels />} />
        <Route path="/drill/:mode/:level?" element={<Drill />} />
        <Route path="/drill-result/:id" element={<DrillResult />} />
        <Route path="/history" element={<History />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Home />} />
      </Routes>
    </HashRouter>
  )
}
