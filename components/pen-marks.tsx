import { cn } from "@/lib/utils"

/** A hand-drawn tick. Drawn, not an icon: use it for the few things worth marking. */
export function PenTick({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden className={cn("size-5 shrink-0 text-brand", className)}>
      <path
        d="M3.4 10.9c1.7 1.1 3 2.6 4.1 4.6 2.1-5 5-8.7 9.1-11.5"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** A pen stroke under a word. Wrap the word in a `relative` inline-block. */
export function PenUnderline({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 200 12"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden
      className={cn("pointer-events-none absolute inset-x-0 -bottom-[0.1em] h-[0.18em] w-full text-brand", className)}
    >
      <path
        d="M2 8.6C38 3.9 76 2.6 116 4.4c29 1.3 55 1.1 82-2"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
