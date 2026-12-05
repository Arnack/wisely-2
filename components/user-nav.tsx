"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { CalendarCheck, CreditCard, Link2, LogOut, Puzzle, Settings, Sparkles, Video, Wallet } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { initials } from "@/lib/format"

interface UserNavProps {
  user: {
    id: string
    email: string
    full_name: string
    avatar_url?: string | null
    role: "user" | "expert"
  }
}

export function UserNav({ user }: UserNavProps) {
  const t = useTranslations("nav.account")
  const router = useRouter()
  const { toast } = useToast()
  const supabase = createClient()
  const isExpert = user.role === "expert"

  // One kind of account: anyone can open a booking page of their own.
  const createPage = async () => {
    const { error } = await supabase.rpc("become_expert")
    if (error) {
      toast({ title: t("createFailed.title"), description: t("createFailed.text"), variant: "destructive" })
      return
    }
    window.location.assign("/")
  }

  const handleSignOut = async () => {
    try {
      await supabase.auth.signOut()
      router.push("/")
      router.refresh()
    } catch (error) {
      toast({
        title: t("signOutFailed.title"),
        description: t("signOutFailed.text"),
        variant: "destructive",
      })
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("menu")}
        className="ml-1 rounded-full ring-offset-background transition-opacity duration-150 hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <Avatar className="size-9">
          <AvatarImage src={user.avatar_url || ""} alt="" />
          <AvatarFallback>{initials(user.full_name)}</AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60" align="end">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium">{user.full_name}</p>
          <p className="truncate text-[0.8125rem] text-muted-foreground">{user.email}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {isExpert ? (
          <>
            <DropdownMenuItem asChild>
              <Link href="/expert/profile">
                <Link2 aria-hidden />
                {t("page")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/appointments">
                <CalendarCheck aria-hidden />
                {t("bookingsMade")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/expert/exercises">
                <Puzzle aria-hidden />
                {t("exercises")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/expert/payouts">
                <Wallet aria-hidden />
                {t("payouts")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/billing">
                <CreditCard aria-hidden />
                {t("billing")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/expert/settings">
                <Settings aria-hidden />
                {t("settings")}
              </Link>
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem onClick={createPage}>
            <Sparkles aria-hidden />
            {t("createPage")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link href="/call-demo">
            <Video aria-hidden />
            {t("testCall")}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={handleSignOut}>
          <LogOut aria-hidden />
          {t("signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
