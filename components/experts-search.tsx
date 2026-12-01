"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import {
  ChevronDown,
  ChevronRight,
  LayoutGrid,
  List,
  LoaderCircle,
  Search,
  SlidersHorizontal,
  Star,
  UserSearch,
  X,
} from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Label } from "@/components/ui/label"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { EmptyState } from "@/components/empty-state"
import { formatMoney, initials, plural } from "@/lib/format"
import { cn } from "@/lib/utils"

interface ExpertData {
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
    full_name: string
    avatar_url: string | null
    email: string
  }
}

interface ExpertsSearchProps {
  initialExperts: ExpertData[]
  expertiseAreas: string[]
}

interface SearchFilters {
  searchTerm: string
  selectedExpertise: string[]
  minRating: number
  maxHourlyRate: number
  subscriptionType: "all" | "free" | "premium"
  sortBy: "rating" | "price" | "reviews" | "newest"
  sortOrder: "asc" | "desc"
}

const ITEMS_PER_PAGE = 12
const MAX_RATE = 500

const DEFAULT_FILTERS: SearchFilters = {
  searchTerm: "",
  selectedExpertise: [],
  minRating: 0,
  maxHourlyRate: MAX_RATE,
  subscriptionType: "all",
  sortBy: "rating",
  sortOrder: "desc",
}

/** Filters that narrow the results (sorting does not). */
function countActive(filters: SearchFilters) {
  return (
    (filters.searchTerm ? 1 : 0) +
    filters.selectedExpertise.length +
    (filters.minRating > 0 ? 1 : 0) +
    (filters.maxHourlyRate < MAX_RATE ? 1 : 0) +
    (filters.subscriptionType !== "all" ? 1 : 0)
  )
}

function Rating({ expert }: { expert: ExpertData }) {
  return (
    <span className="inline-flex items-center gap-1 text-sm tabular-nums">
      <Star className="size-4 fill-star text-star" aria-hidden />
      <span className="font-medium">{Number(expert.rating ?? 0).toFixed(1)}</span>
      <span className="text-muted-foreground">({expert.total_reviews})</span>
    </span>
  )
}

function ExpertCard({ expert }: { expert: ExpertData }) {
  const areas = expert.expertise_areas || []
  return (
    <Link
      href={`/experts/${expert.id}`}
      className="group flex h-full flex-col rounded-xl border bg-card p-5 transition-[border-color,box-shadow] duration-150 hover:border-input hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <div className="flex items-center gap-3">
        <Avatar className="size-12">
          <AvatarImage src={expert.users.avatar_url || ""} alt="" />
          <AvatarFallback>{initials(expert.users.full_name)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <h3 className="type-h3 truncate">{expert.users.full_name}</h3>
          <p className="truncate text-sm text-muted-foreground">{expert.title}</p>
        </div>
      </div>

      {expert.description && (
        <p className="mt-4 line-clamp-2 text-sm leading-6 text-muted-foreground">{expert.description}</p>
      )}

      {areas.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {areas.slice(0, 3).map((area) => (
            <Badge key={area} variant="secondary">
              {area}
            </Badge>
          ))}
          {areas.length > 3 && <Badge variant="outline">+{areas.length - 3}</Badge>}
        </div>
      )}

      <div className="mt-auto flex items-end justify-between gap-3 pt-5">
        <Rating expert={expert} />
        <p className="text-right">
          <span className="type-figure text-lg">{formatMoney(expert.hourly_rate)}</span>
          <span className="text-sm text-muted-foreground"> / hour</span>
        </p>
      </div>
    </Link>
  )
}

function ExpertRow({ expert }: { expert: ExpertData }) {
  const areas = expert.expertise_areas || []
  return (
    <Link
      href={`/experts/${expert.id}`}
      className="flex items-center gap-4 p-4 transition-colors duration-150 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
    >
      <Avatar className="size-12">
        <AvatarImage src={expert.users.avatar_url || ""} alt="" />
        <AvatarFallback>{initials(expert.users.full_name)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <h3 className="truncate font-medium">{expert.users.full_name}</h3>
        <p className="truncate text-sm text-muted-foreground">{expert.title}</p>
        {areas.length > 0 && (
          <div className="mt-2 hidden flex-wrap gap-1.5 sm:flex">
            {areas.slice(0, 4).map((area) => (
              <Badge key={area} variant="secondary">
                {area}
              </Badge>
            ))}
            {areas.length > 4 && <Badge variant="outline">+{areas.length - 4}</Badge>}
          </div>
        )}
      </div>
      <div className="shrink-0 text-right">
        <p>
          <span className="type-figure">{formatMoney(expert.hourly_rate)}</span>
          <span className="text-sm text-muted-foreground"> / hour</span>
        </p>
        <Rating expert={expert} />
      </div>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  )
}

export function ExpertsSearch({ initialExperts, expertiseAreas }: ExpertsSearchProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const supabase = createClient()

  const [experts, setExperts] = useState<ExpertData[]>(initialExperts)
  const [isLoading, setIsLoading] = useState(false)
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid")
  const [currentPage, setCurrentPage] = useState(1)
  const [showFilters, setShowFilters] = useState(false)

  // Filters in force. Every change applies straight away.
  const [filters, setFilters] = useState<SearchFilters>(() => ({
    searchTerm: searchParams.get("search") || "",
    selectedExpertise: searchParams.get("expertise")?.split(",").filter(Boolean) || [],
    minRating: Number(searchParams.get("minRating")) || 0,
    maxHourlyRate: Number(searchParams.get("maxRate")) || MAX_RATE,
    subscriptionType: (searchParams.get("type") as SearchFilters["subscriptionType"]) || "all",
    sortBy: (searchParams.get("sortBy") as SearchFilters["sortBy"]) || "rating",
    sortOrder: (searchParams.get("sortOrder") as SearchFilters["sortOrder"]) || "desc",
  }))

  // What is being typed or dragged, before it is applied.
  const [searchInput, setSearchInput] = useState(filters.searchTerm)
  const [ratingDraft, setRatingDraft] = useState(filters.minRating)
  const [rateDraft, setRateDraft] = useState(filters.maxHourlyRate)

  // Fetch experts with filters
  const fetchExperts = useCallback(
    async (searchFilters: SearchFilters) => {
      setIsLoading(true)
      try {
        let query = supabase
          .from("expert_profiles")
          .select(`
          *,
          users!inner(
            full_name,
            avatar_url,
            email
          )
        `)
          .eq("is_available", true)

        // Apply filters
        if (searchFilters.minRating > 0) {
          query = query.gte("rating", searchFilters.minRating)
        }

        if (searchFilters.maxHourlyRate < MAX_RATE) {
          query = query.lte("hourly_rate", searchFilters.maxHourlyRate)
        }

        if (searchFilters.subscriptionType !== "all") {
          query = query.eq("subscription_type", searchFilters.subscriptionType)
        }

        // Apply sorting
        const sortColumn =
          searchFilters.sortBy === "price"
            ? "hourly_rate"
            : searchFilters.sortBy === "reviews"
              ? "total_reviews"
              : searchFilters.sortBy === "newest"
                ? "created_at"
                : "rating"

        if (searchFilters.sortBy === "rating") {
          query = query.order("subscription_type", { ascending: false })
        }
        query = query.order(sortColumn, { ascending: searchFilters.sortOrder === "asc" })

        const { data, error } = await query

        if (error) throw error

        let filteredData: ExpertData[] = data || []

        // Apply text search and expertise filters on client side for better UX
        if (searchFilters.searchTerm) {
          const searchLower = searchFilters.searchTerm.toLowerCase()
          filteredData = filteredData.filter(
            (expert) =>
              expert.users.full_name.toLowerCase().includes(searchLower) ||
              expert.title.toLowerCase().includes(searchLower) ||
              expert.description?.toLowerCase().includes(searchLower) ||
              (expert.expertise_areas || []).some((area: string) => area.toLowerCase().includes(searchLower)),
          )
        }

        if (searchFilters.selectedExpertise.length > 0) {
          filteredData = filteredData.filter((expert) =>
            searchFilters.selectedExpertise.some((skill) => (expert.expertise_areas || []).includes(skill)),
          )
        }

        setExperts(filteredData)
      } catch (error) {
        console.error("Error fetching experts:", error)
      } finally {
        setIsLoading(false)
      }
    },
    [supabase],
  )

  const applyFilters = useCallback(
    (next: SearchFilters) => {
      setFilters(next)
      setSearchInput(next.searchTerm)
      setRatingDraft(next.minRating)
      setRateDraft(next.maxHourlyRate)
      setCurrentPage(1)
      fetchExperts(next)

      // Keep the URL shareable
      const params = new URLSearchParams()
      if (next.searchTerm) params.set("search", next.searchTerm)
      if (next.selectedExpertise.length > 0) params.set("expertise", next.selectedExpertise.join(","))
      if (next.minRating > 0) params.set("minRating", next.minRating.toString())
      if (next.maxHourlyRate < MAX_RATE) params.set("maxRate", next.maxHourlyRate.toString())
      if (next.subscriptionType !== "all") params.set("type", next.subscriptionType)
      if (next.sortBy !== "rating") params.set("sortBy", next.sortBy)
      if (next.sortOrder !== "desc") params.set("sortOrder", next.sortOrder)

      const newUrl = params.toString() ? `?${params.toString()}` : ""
      router.replace(`/experts${newUrl}`, { scroll: false })
    },
    [fetchExperts, router],
  )

  // A link such as /experts?search=Design arrives with filters already set: honour them.
  const appliedFromUrl = useRef(false)
  useEffect(() => {
    if (appliedFromUrl.current) return
    appliedFromUrl.current = true
    if (countActive(filters) > 0 || filters.sortBy !== "rating" || filters.sortOrder !== "desc") {
      fetchExperts(filters)
    }
  }, [filters, fetchExperts])

  const update = (patch: Partial<SearchFilters>) => applyFilters({ ...filters, ...patch })
  const clearFilters = () => applyFilters(DEFAULT_FILTERS)

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    update({ searchTerm: searchInput.trim() })
  }

  const toggleExpertise = (expertise: string) => {
    update({
      selectedExpertise: filters.selectedExpertise.includes(expertise)
        ? filters.selectedExpertise.filter((e) => e !== expertise)
        : [...filters.selectedExpertise, expertise],
    })
  }

  const paginatedExperts = useMemo(() => {
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE
    return experts.slice(startIndex, startIndex + ITEMS_PER_PAGE)
  }, [experts, currentPage])

  const totalPages = Math.ceil(experts.length / ITEMS_PER_PAGE)
  const activeCount = countActive(filters)

  // One removable chip per filter in force
  const chips: { key: string; label: string; remove: () => void }[] = [
    ...(filters.searchTerm
      ? [{ key: "search", label: `“${filters.searchTerm}”`, remove: () => update({ searchTerm: "" }) }]
      : []),
    ...filters.selectedExpertise.map((skill) => ({
      key: `skill-${skill}`,
      label: skill,
      remove: () => toggleExpertise(skill),
    })),
    ...(filters.minRating > 0
      ? [{ key: "rating", label: `${filters.minRating}+ rating`, remove: () => update({ minRating: 0 }) }]
      : []),
    ...(filters.maxHourlyRate < MAX_RATE
      ? [
          {
            key: "rate",
            label: `Up to ${formatMoney(filters.maxHourlyRate)} / hour`,
            remove: () => update({ maxHourlyRate: MAX_RATE }),
          },
        ]
      : []),
    ...(filters.subscriptionType !== "all"
      ? [
          {
            key: "type",
            label: filters.subscriptionType === "premium" ? "Pro experts" : "Free experts",
            remove: () => update({ subscriptionType: "all" }),
          },
        ]
      : []),
  ]

  return (
    <div className="space-y-5">
      {/* Search */}
      <form onSubmit={handleSubmit} role="search" className="flex gap-2">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search experts"
            placeholder="Name, title or skill"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="pl-9"
          />
        </div>
        <Button type="submit" disabled={isLoading} className="shrink-0">
          {isLoading ? <LoaderCircle className="animate-spin" aria-hidden /> : <Search aria-hidden />}
          <span className="hidden sm:inline">Search</span>
          <span className="sr-only sm:hidden">Search</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          className="shrink-0 md:hidden"
          aria-expanded={showFilters}
          aria-controls="expert-filters"
          onClick={() => setShowFilters((open) => !open)}
        >
          <SlidersHorizontal aria-hidden />
          Filters
          {activeCount > 0 && <span className="tabular-nums text-brand">{activeCount}</span>}
        </Button>
      </form>

      {/* Filters */}
      <div
        id="expert-filters"
        className={cn(
          "grid-cols-1 gap-x-4 gap-y-5 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-5",
          showFilters ? "grid" : "hidden md:grid",
        )}
      >
        <div className="space-y-2">
          <Label id="filter-expertise">Expertise</Label>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                aria-labelledby="filter-expertise"
                className="w-full justify-between px-3 font-normal"
              >
                <span className="truncate">
                  {filters.selectedExpertise.length > 0
                    ? `${filters.selectedExpertise.length} selected`
                    : "All areas"}
                </span>
                <ChevronDown className="opacity-50" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-72 w-64 overflow-y-auto">
              {expertiseAreas.length === 0 && (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">No areas yet</p>
              )}
              {expertiseAreas.map((area) => (
                <DropdownMenuCheckboxItem
                  key={area}
                  checked={filters.selectedExpertise.includes(area)}
                  onCheckedChange={() => toggleExpertise(area)}
                  onSelect={(e) => e.preventDefault()}
                >
                  {area}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="space-y-2">
          <Label id="filter-rating" className="flex justify-between">
            Minimum rating
            <span className="font-normal tabular-nums text-muted-foreground">
              {ratingDraft > 0 ? `${ratingDraft}+` : "Any"}
            </span>
          </Label>
          <div className="flex h-10 items-center">
            <Slider
              aria-labelledby="filter-rating"
              value={[ratingDraft]}
              onValueChange={([value]) => setRatingDraft(value)}
              onValueCommit={([value]) => update({ minRating: value })}
              max={5}
              min={0}
              step={0.5}
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label id="filter-rate" className="flex justify-between">
            Hourly rate
            <span className="font-normal tabular-nums text-muted-foreground">
              {rateDraft >= MAX_RATE ? "Any" : `Up to ${formatMoney(rateDraft)}`}
            </span>
          </Label>
          <div className="flex h-10 items-center">
            <Slider
              aria-labelledby="filter-rate"
              value={[rateDraft]}
              onValueChange={([value]) => setRateDraft(value)}
              onValueCommit={([value]) => update({ maxHourlyRate: value })}
              max={MAX_RATE}
              min={25}
              step={25}
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label id="filter-type">Account</Label>
          <Select
            value={filters.subscriptionType}
            onValueChange={(value) => update({ subscriptionType: value as SearchFilters["subscriptionType"] })}
          >
            <SelectTrigger aria-labelledby="filter-type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All experts</SelectItem>
              <SelectItem value="free">Free experts</SelectItem>
              <SelectItem value="premium">Pro experts</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label id="filter-sort">Sort by</Label>
          <Select
            value={`${filters.sortBy}-${filters.sortOrder}`}
            onValueChange={(value) => {
              const [sortBy, sortOrder] = value.split("-") as [SearchFilters["sortBy"], SearchFilters["sortOrder"]]
              update({ sortBy, sortOrder })
            }}
          >
            <SelectTrigger aria-labelledby="filter-sort">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="rating-desc">Highest rated</SelectItem>
              <SelectItem value="rating-asc">Lowest rated</SelectItem>
              <SelectItem value="price-asc">Price: low to high</SelectItem>
              <SelectItem value="price-desc">Price: high to low</SelectItem>
              <SelectItem value="reviews-desc">Most reviews</SelectItem>
              <SelectItem value="newest-desc">Newest</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Filters in force */}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.remove}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-brand-soft pl-3 pr-2 text-[0.8125rem] font-medium text-brand-soft-foreground transition-colors duration-150 hover:bg-brand-soft/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              {chip.label}
              <X className="size-3.5" aria-hidden />
              <span className="sr-only">Remove filter</span>
            </button>
          ))}
          <Button variant="link" size="sm" onClick={clearFilters} className="px-1">
            Clear all
          </Button>
        </div>
      )}

      {/* Results header */}
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {isLoading ? "Searching…" : plural(experts.length, "expert")}
        </p>

        <div role="group" aria-label="Layout" className="inline-flex rounded-md bg-secondary p-1">
          {(
            [
              { mode: "grid", label: "Grid", icon: LayoutGrid },
              { mode: "list", label: "List", icon: List },
            ] as const
          ).map(({ mode, label, icon: Icon }) => (
            <button
              key={mode}
              type="button"
              aria-pressed={viewMode === mode}
              onClick={() => setViewMode(mode)}
              className={cn(
                "inline-flex size-8 items-center justify-center rounded-[6px] text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                viewMode === mode && "bg-card text-foreground shadow-xs",
              )}
            >
              <Icon className="size-4" aria-hidden />
              <span className="sr-only">{label} view</span>
            </button>
          ))}
        </div>
      </div>

      {/* Results */}
      {paginatedExperts.length > 0 ? (
        <div className={cn("transition-opacity duration-150", isLoading && "opacity-60")}>
          {viewMode === "grid" ? (
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {paginatedExperts.map((expert) => (
                <li key={expert.id}>
                  <ExpertCard expert={expert} />
                </li>
              ))}
            </ul>
          ) : (
            <ul className="row-list">
              {paginatedExperts.map((expert) => (
                <li key={expert.id}>
                  <ExpertRow expert={expert} />
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
          Searching…
        </div>
      ) : (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={UserSearch}
            title="No experts match"
            description={
              activeCount > 0
                ? "Try a broader search, or remove a filter."
                : "No experts are taking bookings right now."
            }
          >
            {activeCount > 0 && (
              <Button onClick={clearFilters} variant="outline">
                Clear all filters
              </Button>
            )}
          </EmptyState>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
            disabled={currentPage === 1}
          >
            Previous
          </Button>
          <p className="text-sm tabular-nums text-muted-foreground">
            Page {currentPage} of {totalPages}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
            disabled={currentPage === totalPages}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  )
}
