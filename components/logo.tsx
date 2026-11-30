import Link from "next/link"
import { BRAND } from "@/lib/brand"
import { cn } from "@/lib/utils"

/** Wordmark set in the heading face with a small evergreen dot. */
export function Logo({ className, href = "/" }: { className?: string; href?: string }) {
  return (
    <Link
      href={href}
      aria-label={`${BRAND.name} home`}
      className={cn(
        "inline-flex items-baseline gap-1 rounded-sm font-heading text-xl leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
    >
      {BRAND.name}
      <span aria-hidden className="size-1.5 rounded-full bg-brand" />
    </Link>
  )
}
