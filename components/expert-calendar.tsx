"use client"

import { useState, useEffect, useCallback } from "react"
import FullCalendar from "@fullcalendar/react"
import dayGridPlugin from "@fullcalendar/daygrid"
import timeGridPlugin from "@fullcalendar/timegrid"
import interactionPlugin from "@fullcalendar/interaction"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Check, Plus, Trash2, X } from "lucide-react"
import { StatStrip } from "@/components/stat-strip"
import { StatusBadge } from "@/components/status-badge"
import { formatMoney, initials } from "@/lib/format"

interface AvailabilitySlot {
  id: string
  expert_id: string
  start_time: string
  end_time: string
  is_booked: boolean
  created_at: string
}

interface Appointment {
  id: string
  user_id: string
  expert_id: string
  availability_slot_id: string
  title: string
  description?: string
  status: "pending" | "approved" | "declined" | "completed" | "cancelled"
  scheduled_at: string
  duration_minutes: number
  users: {
    full_name: string
    avatar_url?: string
  }
}

interface ExpertCalendarProps {
  expertId: string
  initialAvailabilitySlots: AvailabilitySlot[]
  initialAppointments: Appointment[]
  hourlyRate: number
}

interface CalendarEvent {
  id: string
  title: string
  start: string
  end: string
  /** Colours come from the `.ev-*` classes in globals.css, so they follow the theme. */
  classNames?: string[]
  extendedProps?: {
    type: "availability" | "appointment"
    status?: string
    isBooked?: boolean
    clientName?: string
    clientAvatar?: string
    description?: string
  }
}

interface BulkAvailabilityForm {
  date: string
  startTime: string
  endTime: string
  slotDuration: number
  recurring: boolean
  recurringDays: string[]
  recurringWeeks: number
}

interface QuickCreateForm {
  startTime: string
  endTime: string
  slotDuration: number
  splitIntoSlots: boolean
}

export function ExpertCalendar({ 
  expertId, 
  initialAvailabilitySlots, 
  initialAppointments,
  hourlyRate 
}: ExpertCalendarProps) {
  const [availabilitySlots, setAvailabilitySlots] = useState<AvailabilitySlot[]>(initialAvailabilitySlots)
  const [appointments, setAppointments] = useState<Appointment[]>(initialAppointments)
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null)
  const [isEventDialogOpen, setIsEventDialogOpen] = useState(false)
  const [isBulkDialogOpen, setIsBulkDialogOpen] = useState(false)
  const [isQuickCreateDialogOpen, setIsQuickCreateDialogOpen] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [selectedDate, setSelectedDate] = useState<string>("")
  const [selectedTimeRange, setSelectedTimeRange] = useState<{start: Date, end: Date} | null>(null)
  const [showInstructions, setShowInstructions] = useState(false)
  const [showStats, setShowStats] = useState(false)
  
  const [bulkForm, setBulkForm] = useState<BulkAvailabilityForm>({
    date: "",
    startTime: "09:00",
    endTime: "17:00",
    slotDuration: 60,
    recurring: false,
    recurringDays: [],
    recurringWeeks: 4
  })

  const [quickCreateForm, setQuickCreateForm] = useState<QuickCreateForm>({
    startTime: "",
    endTime: "",
    slotDuration: 60,
    splitIntoSlots: true
  })

  const supabase = createClient()
  const { toast } = useToast()

  // Convert slots and appointments to calendar events
  const convertToEvents = useCallback(() => {
    const calendarEvents: CalendarEvent[] = []

    // Add availability slots
    availabilitySlots.forEach(slot => {
      calendarEvents.push({
        id: `slot-${slot.id}`,
        title: slot.is_booked ? "Booked" : "Open",
        start: slot.start_time,
        end: slot.end_time,
        classNames: [slot.is_booked ? "ev-booked" : "ev-available"],
        extendedProps: {
          type: "availability",
          isBooked: slot.is_booked
        }
      })
    })

    // Add appointments
    appointments.forEach(appointment => {
      calendarEvents.push({
        id: `appointment-${appointment.id}`,
        title: `${appointment.title} - ${appointment.users.full_name}`,
        start: appointment.scheduled_at,
        end: new Date(new Date(appointment.scheduled_at).getTime() + appointment.duration_minutes * 60000).toISOString(),
        classNames: [`ev-${appointment.status}`],
        extendedProps: {
          type: "appointment",
          status: appointment.status,
          clientName: appointment.users.full_name,
          clientAvatar: appointment.users.avatar_url,
          description: appointment.description
        }
      })
    })

    setEvents(calendarEvents)
  }, [availabilitySlots, appointments])

  useEffect(() => {
    convertToEvents()
  }, [convertToEvents])

  // Handle date click (for creating new availability)
  const handleDateClick = (selectInfo: any) => {
    const clickedDate = selectInfo.dateStr || selectInfo.start.toISOString().split('T')[0]
    setSelectedDate(clickedDate)
    setBulkForm(prev => ({ ...prev, date: clickedDate }))
    setIsBulkDialogOpen(true)
  }

  // Handle drag selection (for creating availability slots)
  const handleSelect = (selectInfo: any) => {
    const start = selectInfo.start
    const end = selectInfo.end
    
    setSelectedTimeRange({ start, end })
    setQuickCreateForm({
      startTime: start.toTimeString().slice(0, 5),
      endTime: end.toTimeString().slice(0, 5),
      slotDuration: 60,
      splitIntoSlots: true
    })
    setIsQuickCreateDialogOpen(true)
  }

  // Handle event click (for viewing/editing)
  const handleEventClick = (clickInfo: any) => {
    const event = clickInfo.event
    const calendarEvent: CalendarEvent = {
      id: event.id,
      title: event.title,
      start: event.start.toISOString(),
      end: event.end ? event.end.toISOString() : event.start.toISOString(),
      extendedProps: event.extendedProps
    }
    setSelectedEvent(calendarEvent)
    setIsEventDialogOpen(true)
  }

  // Create availability slots from drag selection
  const createQuickAvailability = async () => {
    if (!selectedTimeRange) return

    setIsLoading(true)
    try {
      const slots: Omit<AvailabilitySlot, 'id' | 'created_at'>[] = []

      if (quickCreateForm.splitIntoSlots) {
        // Split into multiple slots based on duration
        let currentTime = new Date(selectedTimeRange.start)
        const endTime = new Date(selectedTimeRange.end)

        while (currentTime < endTime) {
          const slotEnd = new Date(currentTime.getTime() + quickCreateForm.slotDuration * 60 * 1000)
          
          if (slotEnd <= endTime) {
            slots.push({
              expert_id: expertId,
              start_time: currentTime.toISOString(),
              end_time: slotEnd.toISOString(),
              is_booked: false
            })
          }
          
          currentTime = new Date(currentTime.getTime() + quickCreateForm.slotDuration * 60 * 1000)
        }
      } else {
        // Create one big slot for the entire selection
        slots.push({
          expert_id: expertId,
          start_time: selectedTimeRange.start.toISOString(),
          end_time: selectedTimeRange.end.toISOString(),
          is_booked: false
        })
      }

      // Insert slots into database
      const { data, error } = await supabase
        .from('availability_slots')
        .insert(slots)
        .select()

      if (error) throw error

      if (data) {
        setAvailabilitySlots(prev => [...prev, ...data])
        toast({
          title: "Availability added",
          description: `${data.length} slot${data.length > 1 ? 's' : ''} opened for booking.`,
        })
      }

      setIsQuickCreateDialogOpen(false)
      setSelectedTimeRange(null)
      setQuickCreateForm({
        startTime: "",
        endTime: "",
        slotDuration: 60,
        splitIntoSlots: true
      })
    } catch (error) {
      console.error('Error creating availability:', error)
      toast({
        title: "Couldn't add availability",
        description: "Nothing was saved. Try again in a moment.",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  // Create bulk availability slots
  const createBulkAvailability = async () => {
    setIsLoading(true)
    try {
      const slots: Omit<AvailabilitySlot, 'id' | 'created_at'>[] = []
      const startDate = new Date(bulkForm.date)

      const generateSlotsForDate = (date: Date) => {
        const [startHour, startMinute] = bulkForm.startTime.split(':').map(Number)
        const [endHour, endMinute] = bulkForm.endTime.split(':').map(Number)
        
        let currentTime = new Date(date)
        currentTime.setHours(startHour, startMinute, 0, 0)
        
        const endTime = new Date(date)
        endTime.setHours(endHour, endMinute, 0, 0)

        while (currentTime < endTime) {
          const slotEnd = new Date(currentTime.getTime() + bulkForm.slotDuration * 60 * 1000)
          
          if (slotEnd <= endTime) {
            slots.push({
              expert_id: expertId,
              start_time: currentTime.toISOString(),
              end_time: slotEnd.toISOString(),
              is_booked: false
            })
          }
          
          currentTime = new Date(currentTime.getTime() + bulkForm.slotDuration * 60 * 1000)
        }
      }

      if (bulkForm.recurring && bulkForm.recurringDays.length > 0) {
        // Generate recurring slots
        for (let week = 0; week < bulkForm.recurringWeeks; week++) {
          bulkForm.recurringDays.forEach(dayStr => {
            const dayOfWeek = parseInt(dayStr) // 0 = Sunday, 1 = Monday, etc.
            const date = new Date(startDate)
            date.setDate(date.getDate() + (week * 7) + (dayOfWeek - startDate.getDay()))
            
            if (date >= startDate) {
              generateSlotsForDate(date)
            }
          })
        }
      } else {
        // Generate slots for single date
        generateSlotsForDate(startDate)
      }

      // Insert slots into database
      const { data, error } = await supabase
        .from('availability_slots')
        .insert(slots)
        .select()

      if (error) throw error

      if (data) {
        setAvailabilitySlots(prev => [...prev, ...data])
        toast({
          title: "Availability added",
          description: `${data.length} slot${data.length === 1 ? '' : 's'} opened for booking.`,
        })
      }

      setIsBulkDialogOpen(false)
      setBulkForm({
        date: "",
        startTime: "09:00",
        endTime: "17:00",
        slotDuration: 60,
        recurring: false,
        recurringDays: [],
        recurringWeeks: 4
      })
    } catch (error) {
      console.error('Error creating availability:', error)
      toast({
        title: "Couldn't add availability",
        description: "Nothing was saved. Try again in a moment.",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  // Delete availability slot
  const deleteAvailabilitySlot = async (slotId: string) => {
    try {
      const { error } = await supabase
        .from('availability_slots')
        .delete()
        .eq('id', slotId)

      if (error) throw error

      setAvailabilitySlots(prev => prev.filter(slot => slot.id !== slotId))
      toast({
        title: "Slot removed",
        description: "Clients can no longer book that time.",
      })
      setIsEventDialogOpen(false)
    } catch (error) {
      console.error('Error deleting slot:', error)
      toast({
        title: "Couldn't remove the slot",
        description: "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
    }
  }

  // Update appointment status
  const updateAppointmentStatus = async (appointmentId: string, status: string) => {
    try {
      // The server makes the change: it also charges, releases or refunds the client's card.
      const action = { approved: 'approve', declined: 'decline', completed: 'complete', cancelled: 'cancel' }[status]
      const response = await fetch(`/api/bookings/${appointmentId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'failed')

      setAppointments(prev => 
        prev.map(apt => 
          apt.id === appointmentId ? { ...apt, status: status as any } : apt
        )
      )

      toast({
        title: "Appointment updated",
        description: `It is now ${status}.`,
      })
      setIsEventDialogOpen(false)
    } catch (error) {
      console.error('Error updating appointment:', error)
      toast({
        title: "Couldn't update the appointment",
        description: "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
    }
  }

  const getEventDetails = (event: CalendarEvent) => {
    if (event.extendedProps?.type === "availability") {
      const slotId = event.id.replace('slot-', '')
      const slot = availabilitySlots.find(s => s.id === slotId)
      return { type: "availability", data: slot }
    } else if (event.extendedProps?.type === "appointment") {
      const appointmentId = event.id.replace('appointment-', '')
      const appointment = appointments.find(a => a.id === appointmentId)
      return { type: "appointment", data: appointment }
    }
    return null
  }

  return (
    <div className="space-y-4">
      {/* How it works */}
      {showInstructions && (
        <div className="grid gap-4 rounded-xl bg-muted p-4 text-sm sm:grid-cols-2">
          <div>
            <p className="font-medium">Opening hours for booking</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
              <li>Drag across the calendar to open a block of time.</li>
              <li>Click a date, or use Add availability, to repeat it weekly.</li>
            </ul>
          </div>
          <div>
            <p className="font-medium">Managing what is booked</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
              <li>Click any block to see it, approve it or decline it.</li>
              <li>Open slots that nobody has booked can be removed.</li>
            </ul>
          </div>
        </div>
      )}

      {/* Figures */}
      {showStats && (
        <StatStrip
          stats={[
            {
              label: "Open slots",
              value: availabilitySlots.filter(slot => !slot.is_booked).length,
              hint: "Free to book",
            },
            {
              label: "Booked slots",
              value: availabilitySlots.filter(slot => slot.is_booked).length,
              hint: "Taken",
            },
            {
              label: "Requests",
              value: appointments.filter(apt => apt.status === "pending").length,
              hint: "Waiting for your reply",
            },
            { label: "Hourly rate", value: formatMoney(hourlyRate), hint: "Per hour" },
          ]}
        />
      )}

      {/* Calendar Controls */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardDescription>Drag to open time. Click a block to manage it.</CardDescription>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={showInstructions}
                onClick={() => setShowInstructions(!showInstructions)}
              >
                {showInstructions ? "Hide help" : "How it works"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={showStats}
                onClick={() => setShowStats(!showStats)}
              >
                {showStats ? "Hide figures" : "Show figures"}
              </Button>
              <Dialog open={isBulkDialogOpen} onOpenChange={setIsBulkDialogOpen}>
                <DialogTrigger asChild>
                  <Button size="sm">
                    <Plus aria-hidden />
                    Add availability
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-md">
                  <DialogHeader>
                    <DialogTitle>Add availability</DialogTitle>
                    <DialogDescription>
                      Open a block of time and split it into slots clients can book.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="date">Date</Label>
                      <Input
                        id="date"
                        type="date"
                        value={bulkForm.date}
                        onChange={(e) => setBulkForm(prev => ({ ...prev, date: e.target.value }))}
                        required
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="startTime">From</Label>
                        <Input
                          id="startTime"
                          type="time"
                          value={bulkForm.startTime}
                          onChange={(e) => setBulkForm(prev => ({ ...prev, startTime: e.target.value }))}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="endTime">Until</Label>
                        <Input
                          id="endTime"
                          type="time"
                          value={bulkForm.endTime}
                          onChange={(e) => setBulkForm(prev => ({ ...prev, endTime: e.target.value }))}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="slotDuration">Slot length</Label>
                      <Select 
                        value={bulkForm.slotDuration.toString()} 
                        onValueChange={(value) => setBulkForm(prev => ({ ...prev, slotDuration: parseInt(value) }))}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="30">30 minutes</SelectItem>
                          <SelectItem value="60">1 hour</SelectItem>
                          <SelectItem value="90">1.5 hours</SelectItem>
                          <SelectItem value="120">2 hours</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center space-x-2">
                        <Switch
                          id="recurring"
                          checked={bulkForm.recurring}
                          onCheckedChange={(checked) => setBulkForm(prev => ({ ...prev, recurring: checked }))}
                        />
                        <Label htmlFor="recurring">Repeat every week</Label>
                      </div>
                    </div>

                    {bulkForm.recurring && (
                      <>
                        <div className="space-y-2">
                          <Label>On these days</Label>
                          <div className="grid grid-cols-7 gap-1">
                            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, index) => (
                              <Button
                                key={day}
                                type="button"
                                variant={bulkForm.recurringDays.includes(index.toString()) ? "brand" : "outline"}
                                size="sm"
                                aria-pressed={bulkForm.recurringDays.includes(index.toString())}
                                className="px-0 text-xs"
                                onClick={() => {
                                  const dayStr = index.toString()
                                  setBulkForm(prev => ({
                                    ...prev,
                                    recurringDays: prev.recurringDays.includes(dayStr)
                                      ? prev.recurringDays.filter(d => d !== dayStr)
                                      : [...prev.recurringDays, dayStr]
                                  }))
                                }}
                              >
                                {day}
                              </Button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="recurringWeeks">For how long</Label>
                          <Select 
                            value={bulkForm.recurringWeeks.toString()} 
                            onValueChange={(value) => setBulkForm(prev => ({ ...prev, recurringWeeks: parseInt(value) }))}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="1">1 week</SelectItem>
                              <SelectItem value="2">2 weeks</SelectItem>
                              <SelectItem value="4">4 weeks</SelectItem>
                              <SelectItem value="8">8 weeks</SelectItem>
                              <SelectItem value="12">12 weeks</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </>
                    )}

                    <Button 
                      onClick={createBulkAvailability} 
                      disabled={isLoading || !bulkForm.date}
                      className="w-full"
                    >
                      {isLoading ? "Adding…" : "Add availability"}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="calendar-container">
            <FullCalendar
              plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
              initialView="timeGridWeek"
              headerToolbar={{
                left: 'prev,next today',
                center: 'title',
                right: 'dayGridMonth,timeGridWeek,timeGridDay'
              }}
              events={events}
              dateClick={handleDateClick}
              select={handleSelect}
              eventClick={handleEventClick}
              height="620px"
              // slotMinTime="06:00:00"
              // slotMaxTime="22:00:00"
              // businessHours={{
              //   daysOfWeek: [1, 2, 3, 4, 5], // Monday - Friday
              //   startTime: '09:00',
              //   endTime: '18:00',
              // }}
              weekends={true}
              selectable={true}
              selectMirror={true}
              nowIndicator={true}
              eventOverlap={false}
              eventConstraint="businessHours"
              selectConstraint="businessHours"
              unselectAuto={true}
              longPressDelay={300}
            />
          </div>
        </CardContent>
      </Card>

      {/* Quick Create Dialog (from drag selection) */}
      {selectedTimeRange && (
        <Dialog open={isQuickCreateDialogOpen} onOpenChange={setIsQuickCreateDialogOpen}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>Open this time</DialogTitle>
              <DialogDescription className="tabular-nums">
                {selectedTimeRange.start.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, {selectedTimeRange.start.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}–{selectedTimeRange.end.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              {/* <div className="space-y-2">
                <div className="flex items-center space-x-2">
                  <Switch
                    id="splitIntoSlots"
                    checked={quickCreateForm.splitIntoSlots}
                    onCheckedChange={(checked) => setQuickCreateForm(prev => ({ ...prev, splitIntoSlots: checked }))}
                  />
                  <Label htmlFor="splitIntoSlots" className="text-sm">Split into multiple slots</Label>
                </div>
              </div> */}

              {quickCreateForm.splitIntoSlots && (
                <div className="space-y-2">
                  <Label htmlFor="quickSlotDuration">Slot length</Label>
                  <Select 
                    value={quickCreateForm.slotDuration.toString()} 
                    onValueChange={(value) => setQuickCreateForm(prev => ({ ...prev, slotDuration: parseInt(value) }))}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="30">30 minutes</SelectItem>
                      <SelectItem value="60">1 hour</SelectItem>
                      <SelectItem value="90">1.5 hours</SelectItem>
                      <SelectItem value="120">2 hours</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}

              <p className="rounded-md bg-brand-soft p-3 text-sm text-brand-soft-foreground">
                {quickCreateForm.splitIntoSlots ? (
                  <>
                    This opens{" "}
                    <span className="font-semibold tabular-nums">
                      {Math.floor((selectedTimeRange.end.getTime() - selectedTimeRange.start.getTime()) / (quickCreateForm.slotDuration * 60 * 1000))}
                    </span>{" "}
                    slots of {quickCreateForm.slotDuration} minutes.
                  </>
                ) : (
                  <>
                    This opens <span className="font-semibold">1 slot</span> of{" "}
                    {Math.round((selectedTimeRange.end.getTime() - selectedTimeRange.start.getTime()) / (60 * 1000))} minutes.
                  </>
                )}
              </p>

              <div className="flex gap-2">
                <Button 
                  variant="outline"
                  onClick={() => {
                    setIsQuickCreateDialogOpen(false)
                    setSelectedTimeRange(null)
                  }}
                  className="flex-1"
                >
                  Cancel
                </Button>
                <Button 
                  onClick={createQuickAvailability} 
                  disabled={isLoading}
                  className="flex-1"
                >
                  {isLoading ? "Opening…" : "Open slots"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Event Details Dialog */}
      {selectedEvent && (
        <Dialog open={isEventDialogOpen} onOpenChange={setIsEventDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {selectedEvent.extendedProps?.type === "availability" ? "Availability slot" : "Appointment"}
              </DialogTitle>
              <DialogDescription className="tabular-nums">
                {new Date(selectedEvent.start).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}, {new Date(selectedEvent.start).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}–{new Date(selectedEvent.end).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
              </DialogDescription>
            </DialogHeader>

            {selectedEvent.extendedProps?.type === "availability" ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Status</span>
                  <Badge variant={selectedEvent.extendedProps.isBooked ? "secondary" : "brand"}>
                    {selectedEvent.extendedProps.isBooked ? "Booked" : "Open"}
                  </Badge>
                </div>
                
                {!selectedEvent.extendedProps.isBooked && (
                  <Button
                    variant="outline"
                    onClick={() => deleteAvailabilitySlot(selectedEvent.id.replace('slot-', ''))}
                    className="w-full border-destructive/50 text-destructive hover:bg-destructive-soft hover:text-destructive-soft-foreground"
                  >
                    <Trash2 aria-hidden />
                    Remove this slot
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center space-x-3">
                  <Avatar className="h-8 w-8">
                    <AvatarImage src={selectedEvent.extendedProps?.clientAvatar || ""} />
                    <AvatarFallback>{initials(selectedEvent.extendedProps?.clientName)}</AvatarFallback>
                  </Avatar>
                  <div>
                    <p className="font-medium text-sm">{selectedEvent.extendedProps?.clientName}</p>
                    <p className="text-xs text-muted-foreground">{selectedEvent.title}</p>
                  </div>
                </div>

                {selectedEvent.extendedProps?.description && (
                  <p className="rounded-md bg-muted p-3 text-sm">{selectedEvent.extendedProps.description}</p>
                )}

                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Status</span>
                  <StatusBadge status={selectedEvent.extendedProps?.status || "pending"} />
                </div>

                {selectedEvent.extendedProps?.status === "pending" && (
                  <div className="flex gap-2">
                    <Button
                      onClick={() => updateAppointmentStatus(selectedEvent.id.replace('appointment-', ''), 'approved')}
                      className="flex-1"
                    >
                      <Check aria-hidden />
                      Approve
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => updateAppointmentStatus(selectedEvent.id.replace('appointment-', ''), 'declined')}
                      className="flex-1"
                    >
                      <X aria-hidden />
                      Decline
                    </Button>
                  </div>
                )}

                {selectedEvent.extendedProps?.status === "approved" && (
                  <Button
                    variant="outline"
                    onClick={() => updateAppointmentStatus(selectedEvent.id.replace('appointment-', ''), 'completed')}
                    className="w-full"
                  >
                    <Check aria-hidden />
                    Mark as completed
                  </Button>
                )}
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}

      {/* Legend */}
      <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[0.8125rem] leading-5 text-muted-foreground" aria-label="Calendar legend">
        {[
          { label: "Open", swatch: "border-brand bg-brand-soft" },
          { label: "Booked or completed", swatch: "border-input bg-secondary" },
          { label: "Awaiting your reply", swatch: "border-warning bg-warning-soft" },
          { label: "Confirmed", swatch: "border-brand bg-brand" },
          { label: "Declined", swatch: "border-destructive bg-destructive-soft" },
        ].map((item) => (
          <li key={item.label} className="flex items-center gap-2">
            <span aria-hidden className={`size-3 rounded-[4px] border ${item.swatch}`} />
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  )
} 