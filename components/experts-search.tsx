"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import {
  ChevronDown,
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
import { initials } from "@/lib/format"
import { cn } from "@/lib/utils"
import { EXPERT_FIELDS, fieldArgs, isExpertField, isTutorField, offeredField, type ExpertField } from "@/lib/expert-field"
import { dateLocale } from "@/lib/i18n"
import { languageName } from "@/lib/i18n-format"

interface ExpertData {
  id: string
  user_id: string
  title: string
  description: string | null
  expertise_areas: string[]
  /** The path of the booking page. */
  handle: string
  /** What they offer, for the "from" price. */
  services?: { price_cents: number; is_active: boolean; newcomers_only: boolean }[] | null
  subscription_type: "free" | "premium"
  is_available: boolean
  rating: number
  total_reviews: number
  /** The expert asked to keep reviews off their public pages; it counts only while they are on Pro. */
  reviews_hidden?: boolean | null
  created_at: string
  updated_at: string
  field: string
  teaches: string[] | null
  users: {
    full_name: string
    avatar_url: string | null
  }
}

/** The lowest price of what an expert offers, in cents; a trial does not count. Null when nothing is on offer. */
function fromCents(expert: ExpertData): number | null {
  const prices = (expert.services ?? []).filter((s) => s.is_active && !s.newcomers_only).map((s) => s.price_cents)
  return prices.length > 0 ? Math.min(...prices) : null
}

interface ExpertsSearchProps {
  initialExperts: ExpertData[]
  expertiseAreas: string[]
  /** Languages some available tutor teaches, for the filter. */
  languages: string[]
}

interface SearchFilters {
  field: "all" | ExpertField
  /** A language taught; only with the languages field. */
  language: string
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
  field: "all",
  language: "",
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
    (filters.field !== "all" ? 1 : 0) +
    (filters.language ? 1 : 0) +
    (filters.searchTerm ? 1 : 0) +
    filters.selectedExpertise.length +
    (filters.minRating > 0 ? 1 : 0) +
    (filters.maxHourlyRate < MAX_RATE ? 1 : 0) +
    (filters.subscriptionType !== "all" ? 1 : 0)
  )
}

/**
 * A price in dollars: "$90" for whole amounts, "$90.50" otherwise. Written the
 * same in every language, as on the booking pages (`formatCents`), so that a
 * price does not change its look between the directory and the page it leads to.
 */
function moneyText(amount: number): string {
  return `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}`
}

/** A rating to one decimal, rounded as it always was: "4.8", or "4,8" where the language writes a comma. */
function ratingText(rating: number, locale: string): string {
  return new Intl.NumberFormat(dateLocale(locale), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    Number(rating.toFixed(1)),
  )
}

/** A number as it is ("12", "4.5"), with the decimal mark of the visitor's language. */
function numberText(value: number, locale: string): string {
  return new Intl.NumberFormat(dateLocale(locale), { maximumFractionDigits: 20, useGrouping: false }).format(value)
}

function Rating({ expert }: { expert: ExpertData }) {
  const locale = useLocale()
  // Kept off the card as it is off their page. The empty box holds the price to the right.
  if (expert.reviews_hidden && expert.subscription_type === "premium") return <span />
  return (
    <span className="inline-flex items-center gap-1 text-sm tabular-nums">
      <Star className="size-4 fill-star text-star" aria-hidden />
      <span className="font-medium">{ratingText(Number(expert.rating ?? 0), locale)}</span>
      <span className="text-muted-foreground">({numberText(expert.total_reviews, locale)})</span>
    </span>
  )
}

function ExpertCard({ expert }: { expert: ExpertData }) {
  const t = useTranslations("directory")
  const common = useTranslations("common")
  const locale = useLocale()
  const areas = expert.expertise_areas || []
  const teaches = isTutorField(expert.field) ? expert.teaches || [] : []
  return (
    <Link
      href={`/${expert.handle}`}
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

      {teaches.length > 0 && (
        <p className="mt-3 truncate text-sm">
          {t.rich("card.teaches", {
            languages: teaches.map((language) => languageName(language, locale)).join(", "),
            label: (chunks) => <span className="text-muted-foreground">{chunks}</span>,
            names: (chunks) => <span className="font-medium">{chunks}</span>,
          })}
        </p>
      )}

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
          {areas.length > 3 && <Badge variant="outline">+{numberText(areas.length - 3, locale)}</Badge>}
        </div>
      )}

      <div className="mt-auto flex items-end justify-between gap-3 pt-5">
        <Rating expert={expert} />
        {fromCents(expert) !== null && (
          <p className="text-right">
            {fromCents(expert) === 0 ? (
              <span className="type-figure text-lg">{common("price.free")}</span>
            ) : (
              t.rich("card.from", {
                price: moneyText((fromCents(expert) ?? 0) / 100),
                label: (chunks) => <span className="text-sm text-muted-foreground">{chunks}</span>,
                amount: (chunks) => <span className="type-figure text-lg">{chunks}</span>,
              })
            )}
          </p>
        )}
      </div>
    </Link>
  )
}

export function ExpertsSearch({ initialExperts, expertiseAreas, languages }: ExpertsSearchProps) {
  const t = useTranslations("directory")
  const common = useTranslations("common")
  const locale = useLocale()
  const router = useRouter()
  const searchParams = useSearchParams()
  const supabase = createClient()

  const [experts, setExperts] = useState<ExpertData[]>(initialExperts)
  const [isLoading, setIsLoading] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const [showFilters, setShowFilters] = useState(false)

  // Filters in force. Every change applies straight away.
  const [filters, setFilters] = useState<SearchFilters>(() => ({
    field: isExpertField(searchParams.get("field")) ? offeredField(searchParams.get("field")) : "all",
    language: searchParams.get("field") === "languages" ? searchParams.get("language") || "" : "",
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
            avatar_url
          ),
          services(price_cents, is_active, newcomers_only)
        `)
          .eq("is_available", true)
          // The directory lists only those who asked to be in it.
          .eq("listed", true)

        // Apply filters
        if (searchFilters.field !== "all") {
          // Pages made before consulting had its own name are kept under it.
          query = searchFilters.field === "consulting" ? query.in("field", ["consulting", "it"]) : query.eq("field", searchFilters.field)
        }

        if (searchFilters.field === "languages" && searchFilters.language) {
          query = query.contains("teaches", [searchFilters.language])
        }

        if (searchFilters.minRating > 0) {
          query = query.gte("rating", searchFilters.minRating)
        }

        if (searchFilters.subscriptionType !== "all") {
          query = query.eq("subscription_type", searchFilters.subscriptionType)
        }

        // Apply sorting
        const sortColumn =
          searchFilters.sortBy === "price"
            ? // Prices belong to what each expert offers; they are sorted below, once loaded.
              "rating"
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

        // Price: by the lowest price of what each one offers.
        if (searchFilters.maxHourlyRate < MAX_RATE) {
          filteredData = filteredData.filter((expert) => (fromCents(expert) ?? 0) <= searchFilters.maxHourlyRate * 100)
        }
        if (searchFilters.sortBy === "price") {
          const direction = searchFilters.sortOrder === "asc" ? 1 : -1
          filteredData = [...filteredData].sort((a, b) => direction * ((fromCents(a) ?? 0) - (fromCents(b) ?? 0)))
        }

        // Apply text search and expertise filters on client side for better UX
        if (searchFilters.searchTerm) {
          const searchLower = searchFilters.searchTerm.toLowerCase()
          filteredData = filteredData.filter(
            (expert) =>
              expert.users.full_name.toLowerCase().includes(searchLower) ||
              expert.title.toLowerCase().includes(searchLower) ||
              expert.description?.toLowerCase().includes(searchLower) ||
              (expert.teaches || []).some((language: string) => language.toLowerCase().includes(searchLower)) ||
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
      if (next.field !== "all") params.set("field", next.field)
      if (next.language) params.set("language", next.language)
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
  // What the Filters panel itself is narrowing by (the search box is counted apart).
  // The field tabs and the language picker are on show, so they are not counted either.
  const narrowing =
    activeCount - (filters.searchTerm ? 1 : 0) - (filters.field !== "all" ? 1 : 0) - (filters.language ? 1 : 0)
  // Whom the page speaks of: tutors, coaches, consultants, or experts when every field is shown.
  const pro = filters.field === "all" ? "expert" : fieldArgs(filters.field).pro

  // One removable chip per filter in force
  const chips: { key: string; label: string; remove: () => void }[] = [
    ...(filters.language
      ? [{ key: "language", label: languageName(filters.language, locale), remove: () => update({ language: "" }) }]
      : []),
    ...(filters.searchTerm
      ? [{ key: "search", label: t("chips.search", { term: filters.searchTerm }), remove: () => update({ searchTerm: "" }) }]
      : []),
    ...filters.selectedExpertise.map((skill) => ({
      key: `skill-${skill}`,
      label: skill,
      remove: () => toggleExpertise(skill),
    })),
    ...(filters.minRating > 0
      ? [
          {
            key: "rating",
            label: t("chips.rating", { rating: numberText(filters.minRating, locale) }),
            remove: () => update({ minRating: 0 }),
          },
        ]
      : []),
    ...(filters.maxHourlyRate < MAX_RATE
      ? [
          {
            key: "rate",
            label: t("chips.price", { price: moneyText(filters.maxHourlyRate) }),
            remove: () => update({ maxHourlyRate: MAX_RATE }),
          },
        ]
      : []),
    ...(filters.subscriptionType !== "all"
      ? [
          {
            key: "type",
            label: filters.subscriptionType === "premium" ? t("chips.plan.premium", { pro }) : t("chips.plan.free", { pro }),
            remove: () => update({ subscriptionType: "all" }),
          },
        ]
      : []),
  ]

  return (
    <div className="space-y-5">
      {/* What kind of help: language tutors first */}
      <nav aria-label={t("fields.label")} className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {(["all", ...EXPERT_FIELDS.map((field) => field.value)] as const).map((value) => {
          const option = {
            value,
            // The older "it" is not offered; its name is consulting's.
            short: value === "all" ? t("fields.all") : common(`field.${value === "it" ? "consulting" : value}.short`),
          }
          const active = filters.field === option.value
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => update({ field: option.value, language: "" })}
              className={cn(
                "inline-flex h-10 shrink-0 items-center rounded-full border px-4 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                active
                  ? "border-brand bg-brand text-brand-foreground"
                  : "border-input bg-card hover:bg-accent hover:text-accent-foreground",
              )}
            >
              {option.short}
            </button>
          )
        })}
      </nav>

      {/* Search, with filters and order beside it */}
      <div className="flex flex-col gap-2 md:flex-row">
        <form onSubmit={handleSubmit} role="search" className="flex flex-1 gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              aria-label={t("search.label", { pro })}
              placeholder={t("search.placeholder", { field: filters.field })}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="pl-9"
            />
          </div>
          <Button type="submit" disabled={isLoading} className="shrink-0">
            {isLoading ? <LoaderCircle className="animate-spin" aria-hidden /> : <Search aria-hidden />}
            <span className="hidden sm:inline">{t("search.submit")}</span>
            <span className="sr-only sm:hidden">{t("search.submit")}</span>
          </Button>
        </form>

        <div className="flex gap-2">
          {filters.field === "languages" && languages.length > 0 && (
            <Select
              value={filters.language || "any"}
              onValueChange={(value) => update({ language: value === "any" ? "" : value })}
            >
              <SelectTrigger aria-label={t("language.label")} className="flex-1 md:w-44 md:flex-none">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">{t("language.any")}</SelectItem>
                {languages.map((language) => (
                  // The value stays the name as stored; only what is shown is in the visitor's language.
                  <SelectItem key={language} value={language}>
                    {languageName(language, locale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            type="button"
            variant="outline"
            className="shrink-0"
            aria-expanded={showFilters}
            aria-controls="expert-filters"
            onClick={() => setShowFilters((open) => !open)}
          >
            <SlidersHorizontal aria-hidden />
            {t("filters.button")}
            {narrowing > 0 && <span className="tabular-nums text-brand">{numberText(narrowing, locale)}</span>}
          </Button>
          <Select
            value={`${filters.sortBy}-${filters.sortOrder}`}
            onValueChange={(value) => {
              const [sortBy, sortOrder] = value.split("-") as [SearchFilters["sortBy"], SearchFilters["sortOrder"]]
              update({ sortBy, sortOrder })
            }}
          >
            <SelectTrigger aria-label={t("sort.label")} className="flex-1 md:w-48 md:flex-none">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="rating-desc">{t("sort.ratingDesc")}</SelectItem>
              <SelectItem value="price-asc">{t("sort.priceAsc")}</SelectItem>
              <SelectItem value="price-desc">{t("sort.priceDesc")}</SelectItem>
              <SelectItem value="reviews-desc">{t("sort.reviewsDesc")}</SelectItem>
              <SelectItem value="newest-desc">{t("sort.newestDesc")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Filters: out of the way until asked for. What is in force shows as chips below. */}
      <div
        id="expert-filters"
        className={cn(
          "grid-cols-1 gap-x-6 gap-y-5 rounded-xl border bg-card p-4 sm:grid-cols-3",
          showFilters ? "grid" : "hidden",
        )}
      >
        <div className="space-y-2">
          <Label id="filter-expertise">{t("filters.expertise.label")}</Label>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                aria-labelledby="filter-expertise"
                className="w-full justify-between px-3 font-normal"
              >
                <span className="truncate">
                  {filters.selectedExpertise.length > 0
                    ? t("filters.expertise.selected", { count: filters.selectedExpertise.length })
                    : t("filters.expertise.all")}
                </span>
                <ChevronDown className="opacity-50" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-72 w-64 overflow-y-auto">
              {expertiseAreas.length === 0 && (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">{t("filters.expertise.empty")}</p>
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
            {t("filters.rating.label")}
            <span className="font-normal tabular-nums text-muted-foreground">
              {ratingDraft > 0 ? t("filters.rating.atLeast", { rating: numberText(ratingDraft, locale) }) : t("filters.rating.any")}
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
            {t("filters.price.label")}
            <span className="font-normal tabular-nums text-muted-foreground">
              {rateDraft >= MAX_RATE ? t("filters.price.any") : t("filters.price.upTo", { price: moneyText(rateDraft) })}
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
              <span className="sr-only">{t("chips.remove")}</span>
            </button>
          ))}
          <Button variant="link" size="sm" onClick={clearFilters} className="px-1">
            {t("chips.clearAll")}
          </Button>
        </div>
      )}

      <p className="text-sm text-muted-foreground" aria-live="polite">
        {isLoading ? t("results.searching") : t("results.count", { pro, count: experts.length })}
      </p>

      {/* Results */}
      {paginatedExperts.length > 0 ? (
        <div className={cn("transition-opacity duration-150", isLoading && "opacity-60")}>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {paginatedExperts.map((expert) => (
              <li key={expert.id}>
                <ExpertCard expert={expert} />
              </li>
            ))}
          </ul>
        </div>
      ) : isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
          {t("results.searching")}
        </div>
      ) : (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={UserSearch}
            title={t("empty.title", { pro })}
            description={activeCount > 0 ? t("empty.filtered") : t("empty.none", { pro })}
          >
            {activeCount > 0 && (
              <Button onClick={clearFilters} variant="outline">
                {t("empty.clear")}
              </Button>
            )}
          </EmptyState>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <nav aria-label={t("pages.label")} className="flex items-center justify-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
            disabled={currentPage === 1}
          >
            {t("pages.previous")}
          </Button>
          <p className="text-sm tabular-nums text-muted-foreground">
            {t("pages.position", { page: currentPage, total: totalPages })}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
            disabled={currentPage === totalPages}
          >
            {t("pages.next")}
          </Button>
        </nav>
      )}
    </div>
  )
}
