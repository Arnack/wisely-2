"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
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
  const router = useRouter()
  const { toast } = useToast()
  const supabase = createClient()
  const isExpert = user.role === "expert"

  // One kind of account: anyone can open a booking page of their own.
  const createPage = async () => {
    const { error } = await supabase.rpc("become_expert")
    if (error) {
      toast({ title: "Couldn't create your booking page", description: "Try again in a moment.", variant: "destructive" })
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
        title: "Couldn't sign you out",
        description: "Check your connection and try again.",
        variant: "destructive",
      })
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Account menu"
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
                Your page and link
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/appointments">
                <CalendarCheck aria-hidden />
                Bookings I made
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/expert/exercises">
                <Puzzle aria-hidden />
                Exercises
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/expert/payouts">
                <Wallet aria-hidden />
                Payouts
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/billing">
                <CreditCard aria-hidden />
                Plan and billing
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/expert/settings">
                <Settings aria-hidden />
                Settings
              </Link>
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem onClick={createPage}>
            <Sparkles aria-hidden />
            Create a booking page
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link href="/call-demo">
            <Video aria-hidden />
            Test a call
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={handleSignOut}>
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
