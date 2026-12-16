import { cn } from '@/lib/utils'

/** Check mark that draws itself when `play` flips to true. */
export default function SuccessCheck({ play = true, className }: { play?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('size-4', play && 'success-check-play', className)}
    >
      <path className="success-check-path" d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  )
}
