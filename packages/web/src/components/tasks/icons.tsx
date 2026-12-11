import type { Color, StatusCategory } from "@tasuki/domain/Statuses"
import type { Priority } from "@tasuki/domain/Tasks"
import type { TaskType, TaskTypeIcon as TaskTypeIconName } from "@tasuki/domain/TaskTypes"
import {
  BookmarkIcon,
  BugIcon,
  CircleHelpIcon,
  type LucideIcon,
  StarIcon,
  TrendingUpIcon,
  WrenchIcon,
  ZapIcon
} from "lucide-react"
import { colorStyles, priorityStyles } from "../../lib/tasks.ts"

// Icons drawn as in the design canvas (16px grid, stroked).

const bars: Record<Priority, { on: string; off: string }> = {
  urgent: { on: "M8 2l6.5 11.5h-13zM8 6.5v3.2M8 11.6v.1", off: "" },
  high: { on: "M3.5 13v-3M8 13V7M12.5 13V3.5", off: "" },
  medium: { on: "M3.5 13v-3M8 13V7", off: "M12.5 13V3.5" },
  low: { on: "M3.5 13v-3", off: "M8 13V7M12.5 13V3.5" }
}

export function PriorityIcon({
  priority,
  className = "size-3.75"
}: {
  readonly priority: Priority
  readonly className?: string
}) {
  const { label, color } = priorityStyles[priority]
  const { on, off } = bars[priority]
  return (
    <svg
      role="img"
      aria-label={`Priority: ${label}`}
      viewBox="0 0 16 16"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      <title>{`Priority: ${label}`}</title>
      {off && <path d={off} stroke="currentColor" strokeWidth={2.4} opacity={0.3} />}
      <path d={on} stroke={color} strokeWidth={priority === "urgent" ? 1.5 : 2.4} />
    </svg>
  )
}

// The design's drawings for epic, task and subtask; lucide for the others.
const drawnTypes: Partial<Record<TaskTypeIconName, string>> = {
  epic: "M8 2l6 6-6 6-6-6zM8 6l2 2-2 2-2-2z",
  task: "M4.5 2.5h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM5.5 8.2l1.8 1.8 3.2-3.8",
  subtask: "M3.5 2.5v5a3 3 0 0 0 3 3h6M9.5 7.5l3 3-3 3"
}
const lucideTypes: Partial<Record<TaskTypeIconName, LucideIcon>> = {
  story: BookmarkIcon,
  bug: BugIcon,
  spike: ZapIcon,
  chore: WrenchIcon,
  feature: StarIcon,
  improvement: TrendingUpIcon,
  question: CircleHelpIcon
}

/** A task type's icon in its color, labelled with its name. */
export function TaskTypeIcon({
  type,
  className = "size-3.5",
  decorative = false
}: {
  readonly type: Pick<TaskType, "name" | "icon" | "color"> | undefined
  readonly className?: string
  readonly decorative?: boolean
}) {
  if (!type) return null
  const color = colorStyles[type.color].fg
  const drawn = drawnTypes[type.icon]
  const Lucide = lucideTypes[type.icon]
  if (Lucide && !drawn) {
    return decorative ? (
      <Lucide
        aria-hidden="true"
        color={color}
        strokeWidth={2}
        className={`shrink-0 ${className}`}
      />
    ) : (
      <span title={type.name} className="inline-flex shrink-0 items-center">
        <Lucide
          role="img"
          aria-label={type.name}
          color={color}
          strokeWidth={2}
          className={`shrink-0 ${className}`}
        />
      </span>
    )
  }
  if (decorative) {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`shrink-0 ${className}`}
      >
        <path d={drawn ?? ""} />
      </svg>
    )
  }
  return (
    <svg
      role="img"
      aria-label={type.name}
      viewBox="0 0 16 16"
      fill="none"
      stroke={color}
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      <title>{type.name}</title>
      <path d={drawn ?? ""} />
    </svg>
  )
}

/** A task type's icon and name as a compact tinted badge. */
export function TaskTypeBadge({
  type,
  className = ""
}: {
  readonly type: Pick<TaskType, "name" | "icon" | "color"> | undefined
  readonly className?: string
}) {
  if (!type) return null
  const { fg, bg, dot } = colorStyles[type.color]
  return (
    <span
      className={`inline-flex h-5 max-w-28 shrink-0 items-center gap-1 rounded-full px-1.5 text-[11px] leading-none font-medium ${className}`}
      style={{
        color: fg,
        backgroundColor: bg,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${dot} 28%, transparent)`
      }}
    >
      <TaskTypeIcon type={type} className="size-3" decorative />
      <span className="truncate">{type.name}</span>
    </span>
  )
}

/** A status: its color, filled to show the category (empty, half, checked). */
export function StatusIcon({
  color,
  category,
  className = "size-3.5"
}: {
  readonly color: Color
  readonly category: StatusCategory
  readonly className?: string
}) {
  const { dot } = colorStyles[color]
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className={`shrink-0 ${className}`}>
      <circle cx="8" cy="8" r="5.5" stroke={dot} strokeWidth={1.6} />
      {category === "in_progress" && <path d="M8 4a4 4 0 0 1 0 8z" fill={dot} />}
      {category === "done" && (
        <>
          <circle cx="8" cy="8" r="5.5" fill={dot} />
          <path
            d="M5.2 8.2l2 2 3.6-4"
            stroke="#121214"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  )
}

/** A small round swatch for a label color. */
export function ColorDot({
  color,
  className = "size-1.5"
}: {
  readonly color: Color
  readonly className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 rounded-full ${className}`}
      style={{ background: colorStyles[color].fg }}
    />
  )
}
