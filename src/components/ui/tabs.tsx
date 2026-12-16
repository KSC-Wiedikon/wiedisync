import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Tabs as TabsPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      orientation={orientation}
      className={cn(
        "group/tabs flex gap-2 data-[orientation=horizontal]:flex-col",
        className
      )}
      {...props}
    />
  )
}

// No pinned height: a wrapping strip grows instead of painting over the content
// below it (the old `h-9` trap, see memory "TabsList wrap overlap").
const tabsListVariants = cva(
  "group/tabs-list relative inline-flex h-auto w-fit items-center text-muted-foreground group-data-[orientation=vertical]/tabs:h-fit group-data-[orientation=vertical]/tabs:flex-col",
  {
    variants: {
      variant: {
        // svrz iOS-style segmented control: sunken track, active = card chip.
        default:
          "min-h-11 flex-wrap justify-center gap-1 rounded-xl bg-muted p-1 sm:min-h-9 dark:bg-muted",
        // Underline tabs on a hairline rule.
        line: "gap-4 rounded-none border-b border-border bg-transparent p-0",
        // svrz filter pills: selection is the inverted neutral, never primary.
        pills: "gap-1.5 overflow-x-auto bg-transparent p-0",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function TabsList({
  className,
  variant = "default",
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> &
  VariantProps<typeof tabsListVariants>) {
  const listRef = React.useRef<HTMLDivElement>(null)
  // Segmented control: one "card" chip glides to the active tab instead of each tab
  // swapping its own background. `box` is null until measured (and for other variants),
  // in which case the triggers paint their own active background as before.
  const [box, setBox] = React.useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [animate, setAnimate] = React.useState(false)
  const glide = variant === "default"

  React.useLayoutEffect(() => {
    const list = listRef.current
    if (!glide || !list) return
    const measure = () => {
      const tab = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
      if (!tab || tab.offsetWidth === 0) return setBox(null)
      setBox({ x: tab.offsetLeft, y: tab.offsetTop, w: tab.offsetWidth, h: tab.offsetHeight })
    }
    measure()
    const mo = new MutationObserver(measure)
    mo.observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-state"] })
    const ro = new ResizeObserver(measure)
    ro.observe(list)
    // Labels and counts change inside a tab without resizing the list.
    const watchTabs = () => list.querySelectorAll('[role="tab"]').forEach((t) => ro.observe(t))
    watchTabs()
    const mo2 = new MutationObserver(() => { watchTabs(); measure() })
    mo2.observe(list, { subtree: true, childList: true, characterData: true })
    // Switch the transition on only after the first paint, so the chip never glides in from 0.
    const raf = requestAnimationFrame(() => setAnimate(true))
    return () => {
      mo.disconnect()
      mo2.disconnect()
      ro.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [glide])

  return (
    <TabsPrimitive.List
      ref={listRef}
      data-slot="tabs-list"
      data-variant={variant}
      data-glide={glide && box ? "on" : undefined}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    >
      {glide && box && (
        <span
          aria-hidden="true"
          data-slot="tabs-glide"
          className={cn(
            "pointer-events-none absolute left-0 top-0 rounded-lg bg-card shadow-sm dark:bg-input",
            animate && "transition-[transform,width,height] duration-200 ease-in-out-strong"
          )}
          style={{ width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)` }}
        />
      )}
      {children}
    </TabsPrimitive.List>
  )
}

function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors group-data-[orientation=vertical]/tabs:w-full group-data-[orientation=vertical]/tabs:justify-start hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:h-7 sm:text-[13px] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        // default (segmented)
        "group-data-[variant=default]/tabs-list:hover:bg-stone-200/60 dark:group-data-[variant=default]/tabs-list:hover:bg-white/5 group-data-[variant=default]/tabs-list:data-[state=active]:bg-card group-data-[variant=default]/tabs-list:data-[state=active]:text-foreground group-data-[variant=default]/tabs-list:data-[state=active]:shadow-sm dark:group-data-[variant=default]/tabs-list:data-[state=active]:bg-input group-data-[glide=on]/tabs-list:data-[state=active]:bg-transparent! group-data-[glide=on]/tabs-list:data-[state=active]:shadow-none! dark:group-data-[glide=on]/tabs-list:data-[state=active]:bg-transparent!",
        // line (underline)
        "group-data-[variant=line]/tabs-list:flex-none group-data-[variant=line]/tabs-list:rounded-none group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:px-0.5 group-data-[variant=line]/tabs-list:data-[state=active]:font-semibold group-data-[variant=line]/tabs-list:data-[state=active]:text-foreground",
        "after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-[orientation=horizontal]/tabs:after:inset-x-0 group-data-[orientation=horizontal]/tabs:after:-bottom-px group-data-[orientation=horizontal]/tabs:after:h-[1.5px] group-data-[orientation=vertical]/tabs:after:inset-y-0 group-data-[orientation=vertical]/tabs:after:-right-1 group-data-[orientation=vertical]/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-[state=active]:after:opacity-100",
        // pills (filter pills, inverted-neutral selection)
        "group-data-[variant=pills]/tabs-list:flex-none group-data-[variant=pills]/tabs-list:h-9 group-data-[variant=pills]/tabs-list:rounded-full group-data-[variant=pills]/tabs-list:border-border group-data-[variant=pills]/tabs-list:bg-card group-data-[variant=pills]/tabs-list:px-3.5 group-data-[variant=pills]/tabs-list:text-xs group-data-[variant=pills]/tabs-list:hover:bg-accent group-data-[variant=pills]/tabs-list:data-[state=active]:border-transparent group-data-[variant=pills]/tabs-list:data-[state=active]:bg-selected group-data-[variant=pills]/tabs-list:data-[state=active]:text-selected-foreground",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 outline-none", className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants }
