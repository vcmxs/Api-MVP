"use client"

import { useMemo, useState } from "react"
import type { ReactNode } from "react"
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"
import { enUS, es as esLocale } from "date-fns/locale"
import type { DateRange } from "react-day-picker"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useIsMobile } from "@/components/ui/use-mobile"
import { cn } from "@/lib/utils"
import { useLanguage, useT } from "@/lib/i18n"
import {
  formatPeriodLabel,
  monthPeriod,
  periodMode,
  rangePeriod,
  yearPeriod,
  type ChartPeriod,
} from "@/lib/progression-analytics"

export interface PeriodLabelTriggerProps {
  period: ChartPeriod
  /** Reference day: nothing after it can be selected. */
  today: Date
  dateLocale: string
  /** Oldest year worth browsing, usually the year of the very first logged set. */
  minYear: number
  onChange: (period: ChartPeriod) => void
}

/** Shared arrow button of the month/year grids. */
function NavButton({
  onClick,
  disabled,
  label,
  children,
}: {
  onClick: () => void
  disabled: boolean
  label: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="rounded-md p-1 text-[#555555] transition-colors hover:text-white disabled:opacity-25"
    >
      {children}
    </button>
  )
}

function GridButton({
  active,
  disabled,
  onClick,
  children,
}: {
  active: boolean
  disabled: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-current={active ? "date" : undefined}
      className={cn(
        "rounded-md px-1 py-1.5 text-[11px] font-semibold capitalize transition-colors",
        active
          ? "bg-[#00ffff]/15 text-[#00ffff]"
          : "text-[#888888] hover:bg-white/[0.06] hover:text-white",
        disabled && "cursor-not-allowed opacity-25 hover:bg-transparent hover:text-[#888888]",
      )}
    >
      {children}
    </button>
  )
}

/** 12 months of the visible year; months ahead of `today` are not selectable. */
function MonthGrid({
  period,
  today,
  dateLocale,
  minYear,
  onPick,
}: {
  period: ChartPeriod
  today: Date
  dateLocale: string
  minYear: number
  onPick: (period: ChartPeriod) => void
}) {
  const { t } = useT()
  const pv = t.progressionView
  const [year, setYear] = useState(() =>
    period.kind === "month" ? period.anchor.getFullYear() : today.getFullYear(),
  )

  const activeMonth = period.kind === "month" && period.anchor.getFullYear() === year
    ? period.anchor.getMonth()
    : -1
  const currentYear = today.getFullYear()

  return (
    <div className="w-[238px] p-2">
      <div className="mb-1 flex items-center justify-between">
        <NavButton
          onClick={() => setYear((value) => value - 1)}
          disabled={year <= minYear}
          label={pv.prevPeriod}
        >
          <ChevronLeft className="h-4 w-4" />
        </NavButton>
        <span className="text-xs font-bold text-white">{year}</span>
        <NavButton
          onClick={() => setYear((value) => value + 1)}
          disabled={year >= currentYear}
          label={pv.nextPeriod}
        >
          <ChevronRight className="h-4 w-4" />
        </NavButton>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {Array.from({ length: 12 }, (_, index) => index).map((month) => {
          const date = new Date(year, month, 1)
          return (
            <GridButton
              key={month}
              active={activeMonth === month}
              disabled={year === currentYear && month > today.getMonth()}
              onClick={() => onPick(monthPeriod(date))}
            >
              {date.toLocaleDateString(dateLocale, { month: "short" })}
            </GridButton>
          )
        })}
      </div>
    </div>
  )
}

const YEARS_PER_PAGE = 12

function pageStartFor(year: number): number {
  return Math.floor(year / YEARS_PER_PAGE) * YEARS_PER_PAGE
}

/** 12 years per page; years ahead of `today` are not selectable. */
function YearGrid({
  period,
  today,
  minYear,
  onPick,
}: {
  period: ChartPeriod
  today: Date
  minYear: number
  onPick: (period: ChartPeriod) => void
}) {
  const { t } = useT()
  const pv = t.progressionView
  const currentYear = today.getFullYear()
  const selectedYear = period.kind === "year" ? period.year : null
  const [pageStart, setPageStart] = useState(() => pageStartFor(selectedYear ?? currentYear))

  const years = useMemo(
    () => Array.from({ length: YEARS_PER_PAGE }, (_, index) => pageStart + index),
    [pageStart],
  )
  const firstPageStart = pageStartFor(minYear)

  return (
    <div className="w-[238px] p-2">
      <div className="mb-1 flex items-center justify-between">
        <NavButton
          onClick={() => setPageStart((value) => value - YEARS_PER_PAGE)}
          disabled={pageStart <= firstPageStart}
          label={pv.prevPeriod}
        >
          <ChevronLeft className="h-4 w-4" />
        </NavButton>
        <span className="text-xs font-bold text-white">
          {pageStart}–{pageStart + YEARS_PER_PAGE - 1}
        </span>
        <NavButton
          onClick={() => setPageStart((value) => value + YEARS_PER_PAGE)}
          disabled={pageStart + YEARS_PER_PAGE > currentYear}
          label={pv.nextPeriod}
        >
          <ChevronRight className="h-4 w-4" />
        </NavButton>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {years.map((year) => (
          <GridButton
            key={year}
            active={selectedYear === year}
            disabled={year > currentYear}
            onClick={() => onPick(yearPeriod(year))}
          >
            {year}
          </GridButton>
        ))}
      </div>
    </div>
  )
}

/**
 * Free range picker. Both ends are inclusive and nothing past `today` can be
 * selected, so the chart never shows an empty future window.
 */
function RangeCalendar({
  period,
  today,
  onPick,
}: {
  period: ChartPeriod
  today: Date
  onPick: (period: ChartPeriod) => void
}) {
  const { t } = useT()
  const pv = t.progressionView
  const { language } = useLanguage()
  const isMobile = useIsMobile()

  const selected: DateRange | undefined =
    period.kind === "range" ? { from: period.start, to: period.end } : undefined

  return (
    <div className="[--accent:#243043] [--accent-foreground:#ffffff]">
      <Calendar
        mode="range"
        selected={selected}
        onSelect={(range) => {
          if (range?.from && range.to) onPick(rangePeriod(range.from, range.to))
        }}
        defaultMonth={period.kind === "range" ? period.end : today}
        numberOfMonths={isMobile ? 1 : 2}
        weekStartsOn={1}
        locale={language === "es" ? esLocale : enUS}
        disabled={{ after: today }}
        className="text-white"
      />
      <p className="px-4 pb-3 text-[10px] leading-relaxed text-[#555555]">{pv.rangeHint}</p>
    </div>
  )
}



/**
 * The period label doubles as the picker trigger: month mode opens a month
 * grid, year mode a year grid and range mode the range calendar. The prev/next
 * arrows of the chart keep working on top of it.
 */
export function PeriodLabelTrigger({
  period,
  today,
  dateLocale,
  minYear,
  onChange,
}: PeriodLabelTriggerProps) {
  const { t } = useT()
  const pv = t.progressionView
  const [open, setOpen] = useState(false)

  const mode = periodMode(period)
  const label = useMemo(() => formatPeriodLabel(period, dateLocale), [period, dateLocale])

  const actionLabel =
    mode === "month" ? pv.pickMonth : mode === "year" ? pv.pickYear : pv.rangePickRange

  const pick = (next: ChartPeriod) => {
    onChange(next)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={actionLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={cn(
            "-mx-1 flex items-center gap-1 rounded-md px-1 py-1 text-[11px] font-bold uppercase tracking-wider transition-colors",
            open ? "text-white" : "text-[#555555] hover:text-white",
          )}
        >
          {mode === "range" && <CalendarDays className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{label}</span>
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 shrink-0 transition-transform",
              open ? "rotate-180 text-[#00ffff]" : "text-[#444444]",
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        className="w-auto border-white/[0.10] bg-[#161b22] p-0 shadow-2xl"
      >
        {mode === "month" && (
          <MonthGrid
            period={period}
            today={today}
            dateLocale={dateLocale}
            minYear={minYear}
            onPick={pick}
          />
        )}
        {mode === "year" && (
          <YearGrid period={period} today={today} minYear={minYear} onPick={pick} />
        )}
        {mode === "range" && <RangeCalendar period={period} today={today} onPick={pick} />}
      </PopoverContent>
    </Popover>
  )
}
