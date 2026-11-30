"use client"

import { useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LoaderCircle, Plus, Star, X } from "lucide-react"
import { StatStrip } from "@/components/stat-strip"
import { initials, plural } from "@/lib/format"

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

interface ProfileStats {
  totalAppointments: number
  completedAppointments: number
  upcomingAppointments: number
}

interface ExpertProfileProps {
  expertProfile: ExpertProfileData
  stats: ProfileStats
}

const EXPERTISE_OPTIONS = [
  "Software Engineer", 
  "Product Manager", 
  "UX Designer", 
  "Data Scientist",
  "Marketing Manager", 
  "Business Analyst", 
  "Project Manager",
  "DevOps Engineer", 
  "Frontend Developer", 
  "Backend Developer",
  "English Language Tutor",
  "Chinese Mandarin Tutor",
  "Spanish Language Tutor",
  "French Language Tutor",
  "German Language Tutor",
  "Startup Founder",
  "Technical Writer",
  "Career Coach"
]

export function ExpertProfile({ expertProfile, stats }: ExpertProfileProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [newSkill, setNewSkill] = useState("")
  const [isSkillDialogOpen, setIsSkillDialogOpen] = useState(false)
  
  const [formData, setFormData] = useState({
    full_name: expertProfile.users.full_name,
    title: expertProfile.title,
    description: expertProfile.description || "",
    hourly_rate: expertProfile.hourly_rate || 0,
    expertise_areas: expertProfile.expertise_areas,
    is_available: expertProfile.is_available,
  })

  const supabase = createClient()
  const { toast } = useToast()

  const handleSave = async () => {
    setIsLoading(true)
    try {
      // Update user table
      const { error: userError } = await supabase
        .from("users")
        .update({
          full_name: formData.full_name,
          updated_at: new Date().toISOString(),
        })
        .eq("id", expertProfile.user_id)

      if (userError) throw userError

      // Update expert profile
      const { error: profileError } = await supabase
        .from("expert_profiles")
        .update({
          title: formData.title,
          description: formData.description,
          hourly_rate: formData.hourly_rate,
          expertise_areas: formData.expertise_areas,
          is_available: formData.is_available,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", expertProfile.user_id)

      if (profileError) throw profileError

      toast({
        title: "Profile saved",
        description: "Clients see the new version straight away.",
      })

      // Refresh the page to show updated data
      window.location.reload()
    } catch (error) {
      console.error("Error updating profile:", error)
      toast({
        title: "Couldn't save your profile",
        description: "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  const addSkill = () => {
    if (newSkill && !formData.expertise_areas.includes(newSkill)) {
      setFormData(prev => ({
        ...prev,
        expertise_areas: [...prev.expertise_areas, newSkill]
      }))
      setNewSkill("")
      setIsSkillDialogOpen(false)
    }
  }

  const removeSkill = (skillToRemove: string) => {
    setFormData(prev => ({
      ...prev,
      expertise_areas: prev.expertise_areas.filter(skill => skill !== skillToRemove)
    }))
  }

  return (
    <div className="space-y-6">
      <StatStrip
        stats={[
          { label: "Bookings", value: stats.totalAppointments, hint: "All time" },
          { label: "Completed", value: stats.completedAppointments, hint: "Sessions held" },
          { label: "Upcoming", value: stats.upcomingAppointments, hint: "Requested or confirmed" },
          {
            label: "Rating",
            value: (
              <span className="inline-flex items-center gap-1.5">
                {expertProfile.rating.toFixed(1)}
                <Star className="size-5 fill-star text-star" aria-hidden />
              </span>
            ),
            hint: plural(expertProfile.total_reviews, "review"),
          },
        ]}
      />

      {/* What clients read */}
      <Card>
        <CardHeader>
          <CardTitle>About you</CardTitle>
          <CardDescription>Your name, title, bio and rate, as shown on your public profile.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center gap-4">
            <Avatar className="size-16 text-lg">
              <AvatarImage src={expertProfile.users.avatar_url || ""} alt="" />
              <AvatarFallback>{initials(formData.full_name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="type-h3 truncate">{formData.full_name}</p>
              <p className="truncate text-sm text-muted-foreground">{expertProfile.users.email}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="full_name">Full name</Label>
              <Input
                id="full_name"
                autoComplete="name"
                value={formData.full_name}
                onChange={(e) => setFormData(prev => ({ ...prev, full_name: e.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="title">Professional title</Label>
              <Input
                id="title"
                value={formData.title}
                onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
                placeholder="For example, Senior software engineer"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">Bio</Label>
            <Textarea
              id="description"
              value={formData.description}
              onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
              placeholder="What you have done, and what you can help someone with."
              rows={5}
            />
          </div>

          <div className="space-y-2 md:max-w-xs">
            <Label htmlFor="hourly_rate">Hourly rate (USD)</Label>
            <div className="relative">
              <span
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground"
              >
                $
              </span>
              <Input
                id="hourly_rate"
                type="number"
                inputMode="numeric"
                min="0"
                step="5"
                value={formData.hourly_rate}
                onChange={(e) => setFormData(prev => ({ ...prev, hourly_rate: parseInt(e.target.value) || 0 }))}
                className="pl-7 tabular-nums"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
            <div>
              <Label htmlFor="is_available">Take new bookings</Label>
              <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
                {formData.is_available
                  ? "You appear in search and clients can request a time."
                  : "You are hidden from search and nobody can book you."}
              </p>
            </div>
            <Switch
              id="is_available"
              checked={formData.is_available}
              onCheckedChange={(checked) => setFormData(prev => ({ ...prev, is_available: checked }))}
            />
          </div>
        </CardContent>
      </Card>

      {/* Expertise */}
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <CardTitle>Expertise</CardTitle>
              <CardDescription>Clients filter by these when they search.</CardDescription>
            </div>
            <Dialog open={isSkillDialogOpen} onOpenChange={setIsSkillDialogOpen}>
              <DialogTrigger asChild>
                <Button variant="outline" size="sm">
                  <Plus aria-hidden />
                  Add
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-sm">
                <DialogHeader>
                  <DialogTitle>Add an area of expertise</DialogTitle>
                  <DialogDescription>Pick the one that fits best. You can add more afterwards.</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label id="skill-label">Area</Label>
                    <Select value={newSkill} onValueChange={setNewSkill}>
                      <SelectTrigger aria-labelledby="skill-label">
                        <SelectValue placeholder="Choose one" />
                      </SelectTrigger>
                      <SelectContent>
                        {EXPERTISE_OPTIONS
                          .filter(skill => !formData.expertise_areas.includes(skill))
                          .map(skill => (
                            <SelectItem key={skill} value={skill}>
                              {skill}
                            </SelectItem>
                          ))
                        }
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setIsSkillDialogOpen(false)} className="flex-1">
                      Cancel
                    </Button>
                    <Button onClick={addSkill} disabled={!newSkill} className="flex-1">
                      Add
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </CardHeader>
        <CardContent>
          {formData.expertise_areas.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {formData.expertise_areas.map((skill) => (
                <li key={skill}>
                  <Badge variant="secondary" className="gap-1 py-1 pl-2.5 pr-1 text-[0.8125rem]">
                    {skill}
                    <button
                      type="button"
                      onClick={() => removeSkill(skill)}
                      aria-label={`Remove ${skill}`}
                      className="rounded-[4px] p-0.5 text-muted-foreground transition-colors hover:bg-destructive-soft hover:text-destructive-soft-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X aria-hidden />
                    </button>
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing added yet. Add at least one so clients can find you.</p>
          )}
        </CardContent>
      </Card>

      {/* Account facts */}
      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="type-overline">Plan</dt>
              <dd className="mt-1.5">
                <Badge variant={expertProfile.subscription_type === "premium" ? "brand" : "secondary"}>
                  {expertProfile.subscription_type === "premium" ? "Premium" : "Free"}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="type-overline">Member since</dt>
              <dd className="mt-1.5 font-medium">
                {new Date(expertProfile.users.created_at).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                  timeZone: "UTC",
                })}
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      {/* Save: changes above are not kept until this is pressed */}
      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 flex items-center justify-between gap-4 rounded-xl border bg-card p-3 pl-4 shadow-up md:bottom-4">
        <p className="text-sm text-muted-foreground">Changes are saved only when you press Save.</p>
        <Button variant="pen" onClick={handleSave} disabled={isLoading} className="shrink-0">
          {isLoading && <LoaderCircle className="animate-spin" aria-hidden />}
          {isLoading ? "Saving…" : "Save profile"}
        </Button>
      </div>
    </div>
  )
}
