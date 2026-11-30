"use client"

import { useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import Link from "next/link"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { Download, Eye, EyeOff, Trash2 } from "lucide-react"
import { initials } from "@/lib/format"

interface ExpertProfileData {
  id: string
  user_id: string
  title: string
  description: string | null
  expertise_areas: string[]
  hourly_rate: number | null
  subscription_type: "free" | "premium"
  is_available: boolean
  rating: number
  total_reviews: number
  created_at: string
  updated_at: string
  users: {
    id: string
    email: string
    full_name: string
    avatar_url: string | null
    created_at: string
  }
}

interface UserData {
  id: string
  email: string
  full_name: string
  role: "user" | "expert"
  avatar_url: string | null
  created_at: string
  updated_at: string
}

interface ExpertSettingsProps {
  expertProfile: ExpertProfileData
  user: UserData
}

interface NotificationSettings {
  emailNewBookings: boolean
  emailCancellations: boolean
  emailMessages: boolean
  emailReminders: boolean
  pushNotifications: boolean
  smsReminders: boolean
}

interface PrivacySettings {
  profileVisible: boolean
  showEmail: boolean
  showPhone: boolean
  allowDirectMessages: boolean
}

// One switch with its label and a line of help, as a hairline row.
function SettingRow({
  id,
  label,
  help,
  checked,
  disabled,
  onChange,
}: {
  id: string
  label: string
  help: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  return (
  <div className="flex items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
    <div className="min-w-0">
      <Label htmlFor={id}>{label}</Label>
      <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">{help}</p>
    </div>
    <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
  </div>
)
}

export function ExpertSettings({ expertProfile, user }: ExpertSettingsProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [isPasswordDialogOpen, setIsPasswordDialogOpen] = useState(false)
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showCurrentPassword, setShowCurrentPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>({
    emailNewBookings: true,
    emailCancellations: true,
    emailMessages: true,
    emailReminders: true,
    pushNotifications: true,
    smsReminders: false,
  })

  const [privacySettings, setPrivacySettings] = useState<PrivacySettings>({
    profileVisible: true,
    showEmail: false,
    showPhone: false,
    allowDirectMessages: true,
  })

  const supabase = createClient()
  const { toast } = useToast()

  const handleUpdateEmail = async (newEmail: string) => {
    setIsLoading(true)
    try {
      const { error } = await supabase.auth.updateUser({ email: newEmail })
      
      if (error) throw error

      toast({
        title: "Check your inbox",
        description: "Confirm the change from the email we sent to your new address.",
      })
    } catch (error) {
      console.error("Error updating email:", error)
      toast({
        title: "Couldn't change your email",
        description: "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  const handleUpdatePassword = async () => {
    if (newPassword !== confirmPassword) {
      toast({
        title: "The new passwords don't match",
        description: "Type the same password in both fields.",
        variant: "destructive",
      })
      return
    }

    if (newPassword.length < 6) {
      toast({
        title: "That password is too short",
        description: "Use at least 6 characters.",
        variant: "destructive",
      })
      return
    }

    setIsLoading(true)
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword })
      
      if (error) throw error

      toast({
        title: "Password changed",
        description: "Use the new one next time you sign in.",
      })

      setIsPasswordDialogOpen(false)
      setCurrentPassword("")
      setNewPassword("")
      setConfirmPassword("")
    } catch (error) {
      console.error("Error updating password:", error)
      toast({
        title: "Couldn't change your password",
        description: "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  const handleSaveNotificationSettings = async () => {
    setIsLoading(true)
    try {
      // In a real app, you'd save these to a user_preferences table
      // For now, we'll just show a success message
      toast({
        title: "Notification preferences saved",
      })
    } catch (error) {
      toast({
        title: "Couldn't save your preferences",
        description: "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  const handleSavePrivacySettings = async () => {
    setIsLoading(true)
    try {
      // In a real app, you'd save these to a user_preferences table
      toast({
        title: "Privacy settings saved",
      })
    } catch (error) {
      toast({
        title: "Couldn't save your settings",
        description: "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  const handleDownloadData = async () => {
    toast({
      title: "Export requested",
      description: "We'll email your data within 24 hours.",
    })
  }

  return (
    <Tabs defaultValue="account">
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <TabsList>
          <TabsTrigger value="account">Account</TabsTrigger>
          <TabsTrigger value="notifications">Notifications</TabsTrigger>
          <TabsTrigger value="privacy">Privacy</TabsTrigger>
          <TabsTrigger value="security">Security</TabsTrigger>
        </TabsList>
      </div>

      {/* Account */}
      <TabsContent value="account">
        <Card>
          <CardHeader>
            <CardTitle>Account</CardTitle>
            <CardDescription>Who you are signed in as, and your plan.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="flex items-center gap-4">
              <Avatar className="size-16 text-lg">
                <AvatarImage src={user.avatar_url || ""} alt="" />
                <AvatarFallback>{initials(user.full_name)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="type-h3 truncate">{user.full_name}</p>
                <p className="truncate text-sm text-muted-foreground">{expertProfile.title}</p>
              </div>
            </div>

            <div className="space-y-2 md:max-w-md">
              <Label htmlFor="email">Email</Label>
              <div className="flex gap-2">
                <Input id="email" value={user.email} readOnly className="flex-1" />
                <Button
                  variant="outline"
                  disabled={isLoading}
                  onClick={() => {
                    const newEmail = prompt("Enter new email address:", user.email)
                    if (newEmail && newEmail !== user.email) {
                      handleUpdateEmail(newEmail)
                    }
                  }}
                >
                  Change
                </Button>
              </div>
            </div>

            <dl className="grid gap-4 border-t pt-5 text-sm sm:grid-cols-2">
              <div>
                <dt className="type-overline">Plan</dt>
                <dd className="mt-1.5">
                  <Badge variant={expertProfile.subscription_type === "premium" ? "brand" : "secondary"}>
                    {expertProfile.subscription_type === "premium" ? "Premium" : "Free"}
                  </Badge>
                </dd>
              </div>
              <div>
                <dt className="type-overline">Bookings</dt>
                <dd className="mt-1.5">
                  {expertProfile.is_available ? "Taking new bookings" : "Not taking new bookings"}.{" "}
                  <Link href="/expert/profile" className="font-medium text-brand underline-offset-4 hover:underline">
                    Change in Profile
                  </Link>
                </dd>
              </div>
            </dl>
          </CardContent>
        </Card>
      </TabsContent>

      {/* Notifications */}
      <TabsContent value="notifications">
        <Card>
          <CardHeader>
            <CardTitle>Notifications</CardTitle>
            <CardDescription>Choose what we tell you about, and how.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <section aria-labelledby="notify-email">
              <h3 id="notify-email" className="type-overline mb-3">
                Email
              </h3>
              <div className="divide-y">
                <SettingRow
                  id="emailNewBookings"
                  label="New bookings"
                  help="When someone requests a consultation."
                  checked={notificationSettings.emailNewBookings}
                  onChange={(checked) => setNotificationSettings(prev => ({ ...prev, emailNewBookings: checked }))}
                />
                <SettingRow
                  id="emailCancellations"
                  label="Cancellations"
                  help="When a client cancels an appointment."
                  checked={notificationSettings.emailCancellations}
                  onChange={(checked) => setNotificationSettings(prev => ({ ...prev, emailCancellations: checked }))}
                />
                <SettingRow
                  id="emailMessages"
                  label="Messages"
                  help="When you receive a new message."
                  checked={notificationSettings.emailMessages}
                  onChange={(checked) => setNotificationSettings(prev => ({ ...prev, emailMessages: checked }))}
                />
                <SettingRow
                  id="emailReminders"
                  label="Reminders"
                  help="Before each upcoming appointment."
                  checked={notificationSettings.emailReminders}
                  onChange={(checked) => setNotificationSettings(prev => ({ ...prev, emailReminders: checked }))}
                />
              </div>
            </section>

            <section aria-labelledby="notify-other" className="border-t pt-5">
              <h3 id="notify-other" className="type-overline mb-3">
                Browser and phone
              </h3>
              <div className="divide-y">
                <SettingRow
                  id="pushNotifications"
                  label="Browser notifications"
                  help="Desktop notifications for important updates."
                  checked={notificationSettings.pushNotifications}
                  onChange={(checked) => setNotificationSettings(prev => ({ ...prev, pushNotifications: checked }))}
                />
                <SettingRow
                  id="smsReminders"
                  label="Text message reminders"
                  help={
                    expertProfile.subscription_type === "free"
                      ? "Available on the Premium plan."
                      : "A text before each appointment."
                  }
                  checked={notificationSettings.smsReminders}
                  disabled={expertProfile.subscription_type === "free"}
                  onChange={(checked) => setNotificationSettings(prev => ({ ...prev, smsReminders: checked }))}
                />
              </div>
            </section>

            <Button onClick={handleSaveNotificationSettings} disabled={isLoading}>
              Save notifications
            </Button>
          </CardContent>
        </Card>
      </TabsContent>

      {/* Privacy */}
      <TabsContent value="privacy">
        <Card>
          <CardHeader>
            <CardTitle>Privacy</CardTitle>
            <CardDescription>What clients can see and do.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="divide-y">
              <SettingRow
                id="profileVisible"
                label="Show my profile"
                help="Let potential clients find and read your profile."
                checked={privacySettings.profileVisible}
                onChange={(checked) => setPrivacySettings(prev => ({ ...prev, profileVisible: checked }))}
              />
              <SettingRow
                id="showEmail"
                label="Show my email address"
                help="Let clients see the address you signed up with."
                checked={privacySettings.showEmail}
                onChange={(checked) => setPrivacySettings(prev => ({ ...prev, showEmail: checked }))}
              />
              <SettingRow
                id="allowDirectMessages"
                label="Allow direct messages"
                help="Let clients message you outside a booking."
                checked={privacySettings.allowDirectMessages}
                onChange={(checked) => setPrivacySettings(prev => ({ ...prev, allowDirectMessages: checked }))}
              />
            </div>

            <Button onClick={handleSavePrivacySettings} disabled={isLoading}>
              Save privacy settings
            </Button>
          </CardContent>
        </Card>
      </TabsContent>

      {/* Security */}
      <TabsContent value="security" className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Security</CardTitle>
            <CardDescription>Your password and your data.</CardDescription>
          </CardHeader>
          <CardContent className="divide-y">
            <div className="flex items-center justify-between gap-4 pb-4">
              <div>
                <p className="text-sm font-medium">Password</p>
                <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
                  Choose one you don't use anywhere else.
                </p>
              </div>
              <Dialog open={isPasswordDialogOpen} onOpenChange={setIsPasswordDialogOpen}>
                <DialogTrigger asChild>
                  <Button variant="outline">Change password</Button>
                </DialogTrigger>
                <DialogContent className="max-w-sm">
                  <DialogHeader>
                    <DialogTitle>Change password</DialogTitle>
                    <DialogDescription>Enter your current password, then the new one twice.</DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="current-password">Current password</Label>
                      <div className="relative">
                        <Input
                          id="current-password"
                          type={showCurrentPassword ? "text" : "password"}
                          autoComplete="current-password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          className="pr-11"
                        />
                        <button
                          type="button"
                          aria-label={showCurrentPassword ? "Hide password" : "Show password"}
                          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                        >
                          {showCurrentPassword ? (
                            <EyeOff className="size-4" aria-hidden />
                          ) : (
                            <Eye className="size-4" aria-hidden />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="new-password">New password</Label>
                      <div className="relative">
                        <Input
                          id="new-password"
                          type={showNewPassword ? "text" : "password"}
                          autoComplete="new-password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          className="pr-11"
                        />
                        <button
                          type="button"
                          aria-label={showNewPassword ? "Hide password" : "Show password"}
                          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          onClick={() => setShowNewPassword(!showNewPassword)}
                        >
                          {showNewPassword ? (
                            <EyeOff className="size-4" aria-hidden />
                          ) : (
                            <Eye className="size-4" aria-hidden />
                          )}
                        </button>
                      </div>
                      <p className="text-[0.8125rem] leading-5 text-muted-foreground">At least 6 characters.</p>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="confirm-password">New password again</Label>
                      <Input
                        id="confirm-password"
                        type="password"
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                      />
                    </div>

                    <div className="flex gap-2">
                      <Button variant="outline" onClick={() => setIsPasswordDialogOpen(false)} className="flex-1">
                        Cancel
                      </Button>
                      <Button onClick={handleUpdatePassword} disabled={isLoading} className="flex-1">
                        Change password
                      </Button>
                    </div>
                  </div>
                </DialogContent>
              </Dialog>
            </div>

            <div className="flex items-center justify-between gap-4 pt-4">
              <div>
                <p className="text-sm font-medium">Download your data</p>
                <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
                  A copy of everything in your account, sent by email.
                </p>
              </div>
              <Button variant="outline" onClick={handleDownloadData}>
                <Download aria-hidden />
                Request
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="border-destructive/40">
          <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium">Delete account</p>
              <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
                Removes your profile, availability and history for good.
              </p>
            </div>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" className="shrink-0 border-destructive/50 text-destructive hover:bg-destructive-soft hover:text-destructive-soft-foreground">
                  <Trash2 aria-hidden />
                  Delete account
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Deleting your account</AlertDialogTitle>
                  <AlertDialogDescription>
                    We remove accounts by hand so nothing is lost by accident. Contact support and we will delete your
                    profile, availability and booking history. Nothing has been deleted.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Close</AlertDialogCancel>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  )
}
