import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

export type TabKey = 'upcoming' | 'results' | 'rankings' | 'scoreboard' | 'dashboard'

const TAB_LABELS: Record<TabKey, string> = {
  upcoming: 'tabUpcoming',
  results: 'tabResults',
  rankings: 'tabRankings',
  scoreboard: 'tabScoreboard',
  dashboard: 'tabDashboard',
}

const DEFAULT_TABS: TabKey[] = ['upcoming', 'results', 'rankings', 'scoreboard']

interface GameTabsProps {
  activeTab: TabKey
  onChange: (tab: TabKey) => void
  /** Visible tab keys (default: upcoming/results/rankings/scoreboard). */
  tabs?: TabKey[]
}

export default function GameTabs({ activeTab, onChange, tabs = DEFAULT_TABS }: GameTabsProps) {
  const { t } = useTranslation('games')
  const ref = useRef<HTMLDivElement>(null)
  // Fade only the side that still has tabs to scroll to, so the first tab is not faded at rest.
  const [edge, setEdge] = useState<'none' | 'start' | 'end' | 'mid'>('none')
  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft > 4
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
    setEdge(left && right ? 'mid' : right ? 'start' : left ? 'end' : 'none')
  }, [])
  useEffect(() => {
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [measure, tabs])

  return (
    <div
      ref={ref}
      onScroll={measure}
      className={`flex gap-1 overflow-x-auto border-b border-border ${edge === 'mid' ? 'scroll-fade-x' : ''}`}
      style={edge === 'start' ? { maskImage: 'linear-gradient(to right, #000 calc(100% - 1.25rem), transparent)' } : edge === 'end' ? { maskImage: 'linear-gradient(to right, transparent, #000 1.25rem)' } : undefined}
    >
      {tabs.map((tab) => (
        <button
          key={tab}
          onClick={() => onChange(tab)}
          className={`shrink-0 border-b-2 px-4 py-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:py-2.5 ${
            activeTab === tab
              ? 'border-foreground font-semibold text-foreground'
              : 'border-transparent text-muted-foreground hover:border-input hover:text-foreground'
          }`}
        >
          {t(TAB_LABELS[tab])}
        </button>
      ))}
    </div>
  )
}
