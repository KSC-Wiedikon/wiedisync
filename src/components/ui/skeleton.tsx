import * as React from "react"

import { cn } from "@/lib/utils"

// Loading placeholder (svrz finish): warm stone in light, muted navy in dark, with a
// soft highlight sweep. Each instance starts at its own phase (derived from its id) so
// a stack of skeletons shimmers organically rather than in lockstep.
// Pills: pass `rounded-full`.
function Skeleton({ className, style, ...props }: React.ComponentProps<"div">) {
  const id = React.useId()
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 1000
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("skeleton-shimmer rounded bg-stone-200/80 dark:bg-muted", className)}
      style={{ "--shimmer-delay": `-${(h / 1000) * 1.6}s`, ...style } as React.CSSProperties}
      {...props}
    />
  )
}

export { Skeleton }
