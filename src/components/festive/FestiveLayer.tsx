import { useEffect, useRef } from 'react'
import type { HolidayTheme } from '../../utils/holidays'
import { useFestiveTheme } from '../../hooks/useFestive'

/**
 * Full-screen holiday effect over every page: snow (Christmas), fireworks (NYE),
 * drifting Swiss crosses + a red-white band (1 August), bats + a cobweb (Halloween).
 * Never blocks a tap (pointer-events: none). Off when the device asks for reduced
 * motion; the browser pauses it in a hidden tab.
 */
export default function FestiveLayer() {
  const theme = useFestiveTheme()
  if (!theme) return null
  return (
    <>
      {theme === 'aug1' && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 z-[45] h-1.5"
          style={{ background: 'repeating-linear-gradient(90deg,#e2001a 0 24px,#fff 24px 48px)' }}
        />
      )}
      {theme === 'halloween' && <Cobweb />}
      <EffectCanvas theme={theme} />
    </>
  )
}

function Cobweb() {
  const rays = [0, 15, 30, 45, 60, 75, 90]
  return (
    <svg aria-hidden="true" viewBox="0 0 100 100" className="pointer-events-none fixed right-0 top-0 z-[45] h-24 w-24 opacity-60 dark:opacity-40">
      <g fill="none" stroke="currentColor" strokeWidth=".7" className="text-stone-400 dark:text-stone-300">
        {rays.map((a) => {
          const r = (a * Math.PI) / 180
          return <line key={a} x1="100" y1="0" x2={100 - Math.cos(r) * 100} y2={Math.sin(r) * 100} />
        })}
        {[28, 50, 72, 94].map((d) => (
          <path
            key={d}
            d={rays.map((a, i) => {
              const r = (a * Math.PI) / 180
              return `${i ? 'L' : 'M'}${(100 - Math.cos(r) * d).toFixed(1)} ${(Math.sin(r) * d).toFixed(1)}`
            }).join(' ')}
          />
        ))}
      </g>
    </svg>
  )
}

type Step = (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void

function EffectCanvas({ theme }: { theme: HolidayTheme }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const make = MAKERS[theme]
    if (!canvas || !make || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    let w = 0, h = 0
    const size = () => {
      w = window.innerWidth; h = window.innerHeight
      canvas.width = w * dpr; canvas.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    size()
    window.addEventListener('resize', size)
    const step = make(w, h)
    let raf = 0
    const run = (t: number) => {
      ctx.clearRect(0, 0, w, h)
      step(ctx, w, h, t)
      raf = requestAnimationFrame(run)
    }
    raf = requestAnimationFrame(run)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', size) }
  }, [theme])

  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[45] h-full w-full" />
}

const rand = Math.random

const MAKERS: Partial<Record<HolidayTheme, (w: number, h: number) => Step>> = {
  xmas: (w, h) => {
    const flakes = Array.from({ length: Math.round(Math.min(70, Math.max(30, w / 20))) }, () => ({
      x: rand() * w, y: rand() * h, r: 1 + rand() * 2.2, v: 0.25 + rand() * 0.55, p: rand() * 6,
    }))
    const dark = () => document.documentElement.classList.contains('dark')
    return (ctx, w, h, t) => {
      // Light theme: bluish flakes, white ones would vanish on the stone background.
      ctx.fillStyle = dark() ? 'rgba(255,255,255,.8)' : 'rgba(110,130,190,.55)'
      for (const f of flakes) {
        f.y += f.v
        if (f.y > h + 4) { f.y = -4; f.x = rand() * w }
        ctx.beginPath()
        ctx.arc(f.x + Math.sin(t / 1800 + f.p) * 8, f.y, f.r, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  },

  nye: () => {
    type Spark = { x: number; y: number; vx: number; vy: number; a: number; c: string }
    let sparks: Spark[] = []
    let next = 0, start = -1
    const colours = ['#FDDC29', '#ffffff', '#8ea0ff', '#ff5a7a', '#5ee0a0']
    return (ctx, w, h, t) => {
      if (start < 0) start = t
      if (t > next) {
        // Busy for the first 8 s, then one burst every few seconds.
        next = t + (t - start < 8000 ? 600 + rand() * 600 : 3500 + rand() * 3000)
        const cx = w * (0.15 + rand() * 0.7), cy = h * (0.12 + rand() * 0.3)
        const c = colours[Math.floor(rand() * colours.length)]
        for (let i = 0; i < 60; i++) {
          const a = (i / 60) * Math.PI * 2, v = 1.5 + rand() * 2.2
          sparks.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, a: 1, c })
        }
      }
      for (const s of sparks) {
        s.x += s.vx; s.y += s.vy; s.vy += 0.03; s.vx *= 0.985; s.a -= 0.011
        if (s.a > 0) { ctx.globalAlpha = s.a; ctx.fillStyle = s.c; ctx.fillRect(s.x, s.y, 3, 3) }
      }
      ctx.globalAlpha = 1
      sparks = sparks.filter((s) => s.a > 0)
    }
  },

  aug1: (w, h) => {
    const crosses = Array.from({ length: Math.round(Math.min(24, Math.max(10, w / 50))) }, () => ({
      x: rand() * w, y: rand() * h, v: 0.2 + rand() * 0.4, z: 7 + rand() * 7,
    }))
    return (ctx, w, h) => {
      ctx.globalAlpha = 0.5
      for (const c of crosses) {
        c.y -= c.v
        if (c.y < -14) { c.y = h + 14; c.x = rand() * w }
        const z = c.z
        ctx.fillStyle = '#e2001a'; ctx.fillRect(c.x - z / 2, c.y - z / 2, z, z)
        ctx.fillStyle = '#fff'
        ctx.fillRect(c.x - z * 0.1, c.y - z * 0.32, z * 0.2, z * 0.64)
        ctx.fillRect(c.x - z * 0.32, c.y - z * 0.1, z * 0.64, z * 0.2)
      }
      ctx.globalAlpha = 1
    }
  },

  halloween: (w, h) => {
    const bats = Array.from({ length: 5 }, (_, i) => ({ x: rand() * w, y: 30 + rand() * h * 0.45, v: 0.6 + rand() * 0.8, p: i * 1.7 }))
    return (ctx, w, _h, t) => {
      ctx.fillStyle = document.documentElement.classList.contains('dark') ? '#05030a' : '#2a1838'
      for (const b of bats) {
        b.x += b.v
        if (b.x > w + 20) b.x = -20
        const f = Math.sin(t / 90 + b.p) * 5, y = b.y + Math.sin(t / 600 + b.p) * 6, x = b.x
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.quadraticCurveTo(x - 6, y - 6 - f, x - 13, y - 1 + f * 0.4)
        ctx.quadraticCurveTo(x - 7, y + 1, x, y + 3)
        ctx.quadraticCurveTo(x + 7, y + 1, x + 13, y - 1 + f * 0.4)
        ctx.quadraticCurveTo(x + 6, y - 6 - f, x, y)
        ctx.fill()
      }
    }
  },
}
