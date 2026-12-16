/**
 * One-shot celebration for a milestone that already exists in the product (finishing
 * onboarding). canvas-confetti is loaded on demand so it never weighs on the first
 * paint, and it stays silent under prefers-reduced-motion. Club blue and gold.
 */
export async function celebrate() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const { default: confetti } = await import('canvas-confetti')
  confetti({
    particleCount: 80,
    spread: 70,
    origin: { y: 0.7 },
    colors: ['#4A55A2', '#FFC832', '#a8b0e0', '#ffffff'],
    disableForReducedMotion: true,
  })
}
