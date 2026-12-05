"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Camera, LoaderCircle, Trash2 } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import { AvatarError, removeAvatar, uploadAvatar } from "@/lib/avatar"
import { initials } from "@/lib/format"
import { createClient } from "@/lib/supabase/client"

/**
 * A person's profile picture, with the two things to do with it: put up a new
 * one, or take it away. Whatever is picked is cut to a square and made small
 * in the browser before it is sent (see lib/avatar.ts), so a photo straight
 * from a phone is fine.
 */
export function AvatarEditor({ userId, name, email, initialUrl }: { userId: string; name: string; email: string; initialUrl: string | null }) {
  const t = useTranslations("profile.editor.photo")
  const router = useRouter()
  const { toast } = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [url, setUrl] = useState(initialUrl)
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null)

  const failed = (error: unknown) => {
    const reason = error instanceof AvatarError ? error.reason : "upload"
    toast({ title: t("failed.title"), description: t(`failed.${reason}`), variant: "destructive" })
  }

  const pick = async (file: File | undefined) => {
    if (!file || busy) return
    setBusy("upload")
    try {
      setUrl(await uploadAvatar(createClient(), userId, file, url))
      toast({ title: t("saved") })
      // The header shows the picture too.
      router.refresh()
    } catch (error) {
      failed(error)
    } finally {
      setBusy(null)
      // The same file can be picked again after a failure.
      if (input.current) input.current.value = ""
    }
  }

  const remove = async () => {
    if (busy) return
    setBusy("remove")
    try {
      await removeAvatar(createClient(), userId, url)
      setUrl(null)
      toast({ title: t("removed") })
      router.refresh()
    } catch (error) {
      failed(error)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <Avatar className="size-16 text-lg">
        <AvatarImage src={url || ""} alt="" />
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1 basis-48">
        <p className="type-h3 truncate">{name}</p>
        <p className="truncate text-sm text-muted-foreground">{email}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => pick(event.target.files?.[0])}
        />
        <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => input.current?.click()}>
          {busy === "upload" ? <LoaderCircle className="animate-spin" aria-hidden /> : <Camera aria-hidden />}
          {busy === "upload" ? t("uploading") : url ? t("change") : t("upload")}
        </Button>
        {url && (
          <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={remove}>
            {busy === "remove" ? <LoaderCircle className="animate-spin" aria-hidden /> : <Trash2 aria-hidden />}
            {t("remove")}
          </Button>
        )}
      </div>
      <p className="basis-full text-[0.8125rem] leading-5 text-muted-foreground">{t("hint")}</p>
    </div>
  )
}
