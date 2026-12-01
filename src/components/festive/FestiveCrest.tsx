import { useId, type CSSProperties, type ReactNode } from 'react'
import type { HolidayTheme } from '../../utils/holidays'
import { useFestiveTheme } from '../../hooks/useFestive'
import { cn } from '../../lib/utils'

/**
 * The club crest with today's holiday decoration on top (Santa hat + star, Easter eggs,
 * Swiss flag, pumpkin). The decoration is drawn in the logo's own coordinates
 * (viewBox 253.89 × 277.99, same shape as wiedisync_logo.svg and the blau/weiss PNGs),
 * so it fits the shield at any size. Shield top arch runs (35,40) → (130,21) → (215,38);
 * the KSC band is y 26–60 and the WIEDIKON banner starts at y 63.
 */
export default function FestiveCrest({ src, alt, className, wrapperClassName, wrapperStyle }: {
  src: string
  alt: string
  /** Size of the logo image. */
  className?: string
  /** Margins / centring: on the wrapper, so the decoration stays on the logo box. */
  wrapperClassName?: string
  wrapperStyle?: CSSProperties
}) {
  const theme = useFestiveTheme()
  return (
    // w-fit/h-fit: a grid or flex parent must not stretch the box the decoration is drawn in.
    // Hat and flag reach ~30% above the crest: move it down so a header doesn't cut them off.
    <span
      className={cn('relative inline-flex h-fit w-fit shrink-0', (theme === 'xmas' || theme === 'aug1') && 'translate-y-[15%]', wrapperClassName)}
      style={wrapperStyle}
    >
      <img src={src} alt={alt} className={className} />
      {theme && <CrestDecor theme={theme} />}
    </span>
  )
}

function CrestDecor({ theme }: { theme: HolidayTheme }) {
  // Several crests can be on screen at once: give each its own gradient/filter ids.
  const id = useId().replace(/:/g, '')
  const u = (name: string) => `url(#${id}-${name})`
  const art = ART[theme]
  if (!art) return null
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 253.89 277.99"
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
    >
      <defs>
        <filter id={`${id}-cloth`} x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="2" stdDeviation="2" floodColor="#000" floodOpacity=".25" />
        </filter>
      </defs>
      {art(id, u)}
    </svg>
  )
}

type Art = (id: string, u: (name: string) => string) => ReactNode

const ART: Partial<Record<HolidayTheme, Art>> = {
  xmas: (id, u) => (
    <>
      <defs>
        <linearGradient id={`${id}-red`} x1="0" y1="0" x2="1" y2="0.3">
          <stop offset="0" stopColor="#ef3149" /><stop offset=".55" stopColor="#cc1230" /><stop offset="1" stopColor="#8f0a1f" />
        </linearGradient>
        <linearGradient id={`${id}-fur`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" /><stop offset=".7" stopColor="#f3f5f9" /><stop offset="1" stopColor="#d9dee8" />
        </linearGradient>
        <radialGradient id={`${id}-pom`} cx=".38" cy=".35" r=".7">
          <stop offset="0" stopColor="#ffffff" /><stop offset=".75" stopColor="#eef1f6" /><stop offset="1" stopColor="#cfd5e1" />
        </radialGradient>
        <filter id={`${id}-fluff`} x="-20%" y="-40%" width="140%" height="180%">
          <feTurbulence type="fractalNoise" baseFrequency=".16" numOctaves={3} seed={4} result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale={9} xChannelSelector="R" yChannelSelector="G" result="d" />
          <feDropShadow in="d" dx="0" dy="3" stdDeviation="2.5" floodColor="#1b2350" floodOpacity=".35" />
        </filter>
        <filter id={`${id}-glow`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="5" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      {/* star, top left, twinkling */}
      <g transform="translate(-35 -83) scale(.66)" filter={u('glow')}>
        <path
          className="festive-twinkle"
          d="M50 4 L62 37 L97 38 L69 59 L79 93 L50 73 L21 93 L31 59 L3 38 L38 37 Z"
          fill="#FDDC29" stroke="#fff6b8" strokeWidth="3" strokeLinejoin="round"
        />
      </g>
      {/* hat cone: rises from the brim, flops over to the right */}
      <g filter={u('cloth')}>
        <path
          d="M50 34 C 58 -28, 108 -84, 164 -88 C 214 -91, 250 -60, 257 -10 C 244 -38, 222 -52, 198 -48 C 205 -18, 208 10, 206 34 Q 128 4 50 34 Z"
          fill={u('red')}
        />
        <path d="M198 -48 C 222 -52, 244 -38, 257 -10 C 238 -27, 220 -36, 201 -37 Z" fill="#6e0616" opacity=".75" />
        <path d="M62 24 C 70 -26, 108 -72, 158 -80" fill="none" stroke="#fff" strokeOpacity=".22" strokeWidth="7" strokeLinecap="round" />
        <path d="M170 -86 C 186 -70, 196 -56, 198 -48" fill="none" stroke="#7d0718" strokeOpacity=".5" strokeWidth="2.5" strokeLinecap="round" />
      </g>
      {/* fur brim: follows the shield's top arch and covers the KSC band */}
      <path filter={u('fluff')} fill={u('fur')} d="M18 50 Q 128 -18 236 48 Q 244 62 234 76 Q 128 46 20 78 Q 10 64 18 50 Z" />
      <circle cx="257" cy="-2" r="18" fill={u('pom')} filter={u('fluff')} />
    </>
  ),

  easter: (id, u) => {
    const egg = 'M0 -50 C 28 -50 40 -5 40 15 C 40 40 22 52 0 52 C -22 52 -40 40 -40 15 C -40 -5 -28 -50 0 -50 Z'
    return (
      <>
        <defs>
          <clipPath id={`${id}-egg`}><path d={egg} /></clipPath>
          <radialGradient id={`${id}-shade`} cx=".35" cy=".3" r=".8">
            <stop offset="0" stopColor="#fff" stopOpacity=".55" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#1b2350" stopOpacity=".35" />
          </radialGradient>
          <linearGradient id={`${id}-grass`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7cc455" /><stop offset="1" stopColor="#2f7d3a" /></linearGradient>
        </defs>
        <g filter={u('cloth')}>
          {/* back egg: pink with gold dots */}
          <g transform="translate(250 238) rotate(18) scale(.72)">
            <path d={egg} fill="#f7b9cf" />
            <g clipPath={u('egg')} fill="#FDDC29">
              <circle cx="-18" cy="-14" r="6" /><circle cx="10" cy="-24" r="5" /><circle cx="20" cy="4" r="6" />
              <circle cx="-8" cy="12" r="6" /><circle cx="-26" cy="30" r="5" /><circle cx="12" cy="34" r="6" />
            </g>
            <path d={egg} fill={u('shade')} />
          </g>
          {/* front egg: club blue with a gold zigzag */}
          <g transform="translate(212 250) rotate(-12)">
            <path d={egg} fill="#3D4A99" />
            <g clipPath={u('egg')}>
              <path d="M-45 -6 l10 -10 l10 10 l10 -10 l10 10 l10 -10 l10 10 l10 -10 l10 10 l10 -10 V 6 l-10 10 l-10 -10 l-10 10 l-10 -10 l-10 10 l-10 -10 l-10 10 l-10 -10 l-10 10 Z" fill="#FDDC29" />
              <rect x="-45" y="24" width="90" height="7" fill="#fff" />
              <circle cx="-14" cy="-30" r="4" fill="#fff" /><circle cx="2" cy="-36" r="4" fill="#fff" /><circle cx="16" cy="-28" r="4" fill="#fff" />
            </g>
            <path d={egg} fill={u('shade')} />
            <ellipse cx="-16" cy="-22" rx="7" ry="13" transform="rotate(20 -16 -22)" fill="#fff" opacity=".35" />
          </g>
        </g>
        <path
          fill={u('grass')}
          d="M168 300 C 172 284 170 276 166 266 C 176 276 180 284 182 292 C 184 278 182 268 178 258 C 190 270 194 282 194 294 C 198 282 200 272 198 262 C 208 274 210 286 208 296 C 214 284 218 276 222 270 C 222 282 220 292 218 300 C 226 288 232 280 240 276 C 236 286 234 294 234 300 C 242 290 250 284 258 282 C 252 290 250 296 250 302 C 258 294 266 290 276 290 C 270 296 268 300 268 304 Z"
        />
      </>
    )
  },

  aug1: (id, u) => (
    <>
      <defs>
        <clipPath id={`${id}-cloth-shape`}><path d="M206 -78 C 228 -88 252 -66 296 -76 L 296 -6 C 252 4 228 -18 206 -8 Z" /></clipPath>
        <linearGradient id={`${id}-folds`} x1="206" y1="0" x2="296" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#000" stopOpacity=".18" /><stop offset=".18" stopColor="#fff" stopOpacity=".18" />
          <stop offset=".4" stopColor="#000" stopOpacity=".16" /><stop offset=".65" stopColor="#fff" stopOpacity=".14" />
          <stop offset=".88" stopColor="#000" stopOpacity=".18" /><stop offset="1" stopColor="#fff" stopOpacity=".05" />
        </linearGradient>
        <linearGradient id={`${id}-pole`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#9aa1ad" /><stop offset=".45" stopColor="#f1f3f6" /><stop offset="1" stopColor="#6b7280" />
        </linearGradient>
        <radialGradient id={`${id}-finial`} cx=".35" cy=".35" r=".7">
          <stop offset="0" stopColor="#fff6b8" /><stop offset=".6" stopColor="#FDDC29" /><stop offset="1" stopColor="#b8960f" />
        </radialGradient>
      </defs>
      <g filter={u('cloth')}>
        <rect x="200" y="-88" width="7" height="128" rx="3" fill={u('pole')} />
        <circle cx="203.5" cy="-92" r="7" fill={u('finial')} />
        <g clipPath={u('cloth-shape')}>
          <rect x="200" y="-100" width="110" height="110" fill="#e2001a" />
          {/* cross: 20/32 long and 6/32 wide of the flag, skewed with the wave */}
          <g transform="translate(251 -41) skewY(-4)" fill="#fff">
            <rect x="-8.5" y="-28" width="17" height="56" /><rect x="-28" y="-8.5" width="56" height="17" />
          </g>
          <rect x="200" y="-100" width="110" height="110" fill={u('folds')} />
        </g>
      </g>
      <ellipse cx="203.5" cy="40" rx="7" ry="2.5" fill="#1b2350" opacity=".35" />
    </>
  ),

  halloween: (id, u) => (
    <>
      <defs>
        <radialGradient id={`${id}-pk`} cx=".4" cy=".35" r=".75">
          <stop offset="0" stopColor="#ffb347" /><stop offset=".6" stopColor="#f07a12" /><stop offset="1" stopColor="#b44a05" />
        </radialGradient>
        <radialGradient id={`${id}-pk-side`} cx=".5" cy=".4" r=".7">
          <stop offset="0" stopColor="#f58a1f" /><stop offset="1" stopColor="#9c3d03" />
        </radialGradient>
        <radialGradient id={`${id}-flame`} cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#fff3a0" /><stop offset=".5" stopColor="#ffc21a" /><stop offset="1" stopColor="#ff7a00" />
        </radialGradient>
        <filter id={`${id}-candle`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.5" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      <g transform="translate(26 236)">
        <ellipse cx="0" cy="44" rx="58" ry="7" fill="#000" opacity=".25" />
        <g filter={u('cloth')}>
          <ellipse cx="-34" cy="4" rx="26" ry="40" fill={u('pk-side')} />
          <ellipse cx="34" cy="4" rx="26" ry="40" fill={u('pk-side')} />
          <ellipse cx="-18" cy="4" rx="26" ry="42" fill={u('pk')} />
          <ellipse cx="18" cy="4" rx="26" ry="42" fill={u('pk')} />
          <ellipse cx="0" cy="4" rx="24" ry="43" fill={u('pk')} />
          <path d="M-18 -36 C -26 -10 -26 20 -18 44 M18 -36 C 26 -10 26 20 18 44" fill="none" stroke="#9c3d03" strokeOpacity=".35" strokeWidth="2" />
          <path d="M-5 -36 C -6 -48 -2 -58 8 -62 L 12 -56 C 6 -52 4 -44 5 -36 Z" fill="#5a7a2a" />
          <path d="M6 -40 C 22 -52 30 -40 22 -34 C 16 -30 14 -40 22 -42" fill="none" stroke="#4d6b22" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M-6 -40 C -26 -54 -40 -44 -36 -32 C -24 -36 -14 -36 -6 -40 Z" fill="#4f8a2b" />
          <path d="M-8 -40 C -18 -42 -28 -40 -34 -34" fill="none" stroke="#2e5a17" strokeWidth="1.5" />
        </g>
        <g filter={u('candle')} fill={u('flame')}>
          <path d="M-24 -6 L -10 -20 L -4 -2 Z" />
          <path d="M24 -6 L 10 -20 L 4 -2 Z" />
          <path d="M-4 4 L 0 -4 L 4 4 Z" />
          <path d="M-30 12 C -16 32 16 32 30 12 L 22 16 L 18 10 L 12 18 L 6 12 L 0 20 L -6 12 L -12 18 L -18 10 L -22 16 Z" />
        </g>
      </g>
    </>
  ),
}
