import type { User, UserId } from "@tasuki/domain/Auth"
import type { LabelId, StatusId, TaskId, TaskTypeId } from "@tasuki/domain/Ids"
import { type Color, Colors, type Label, type Status } from "@tasuki/domain/Statuses"
import { Priorities, type Priority, type TaskSummary } from "@tasuki/domain/Tasks"
import type { TaskLevel, TaskType } from "@tasuki/domain/TaskTypes"
import { Button } from "@tasuki/ui/components/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from "@tasuki/ui/components/command"
import { Input } from "@tasuki/ui/components/input"
import { Popover, PopoverContent, PopoverTrigger } from "@tasuki/ui/components/popover"
import { Select, SelectContent, SelectItem, SelectTrigger } from "@tasuki/ui/components/select"
import { CalendarIcon, CheckIcon, PlusIcon, TagIcon } from "lucide-react"
import { type CSSProperties, type ReactNode, useState } from "react"
import { colorStyles, dueInfo, priorityStyles } from "../../lib/tasks.ts"
import { UserAvatar } from "../UserAvatar.tsx"
import { ColorDot, PriorityIcon, StatusIcon, TaskTypeIcon } from "./icons.tsx"

/** The rounded "pill" look of every property control in the task header. */
export const pillClass =
  "flex h-7 items-center gap-2 rounded-full border border-input px-2.5 text-sm hover:bg-accent disabled:cursor-default disabled:hover:bg-transparent data-[disabled]:hover:bg-transparent [&_svg]:shrink-0"

function SelectPill<T extends string>({
  label,
  value,
  disabled,
  onChange,
  display,
  style,
  children
}: {
  readonly label: string
  readonly value: T
  readonly disabled: boolean
  readonly onChange: (value: T) => void
  readonly display: ReactNode
  readonly style?: CSSProperties | undefined
  readonly children: ReactNode
}) {
  return (
    <Select value={value} disabled={disabled} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger
        aria-label={label}
        style={style}
        className={`${pillClass} h-7 w-auto shadow-none data-[size=default]:h-7 dark:bg-transparent [&>svg:last-child]:hidden`}
      >
        {display}
      </SelectTrigger>
      {/* Below the pill: the default "item-aligned" placement needs a SelectValue to align with. */}
      <SelectContent position="popper" align="start">
        {children}
      </SelectContent>
    </Select>
  )
}

export function StatusPill({
  statuses,
  value,
  disabled,
  onChange
}: {
  readonly statuses: ReadonlyArray<Status>
  readonly value: StatusId
  readonly disabled: boolean
  readonly onChange: (statusId: StatusId) => void
}) {
  const current = statuses.find((s) => s.id === value)
  return (
    <SelectPill
      label="Status"
      value={value}
      disabled={disabled}
      onChange={onChange}
      display={
        current && (
          <>
            <StatusIcon color={current.color} category={current.category} />
            {current.name}
          </>
        )
      }
    >
      {statuses.map((s) => (
        <SelectItem key={s.id} value={s.id}>
          <StatusIcon color={s.color} category={s.category} />
          {s.name}
        </SelectItem>
      ))}
    </SelectPill>
  )
}

export function PriorityPill({
  value,
  disabled,
  onChange
}: {
  readonly value: Priority
  readonly disabled: boolean
  readonly onChange: (priority: Priority) => void
}) {
  return (
    <SelectPill
      label="Priority"
      value={value}
      disabled={disabled}
      onChange={onChange}
      display={
        <>
          <PriorityIcon priority={value} />
          {priorityStyles[value].label}
        </>
      }
    >
      {Priorities.map((p) => (
        <SelectItem key={p} value={p}>
          <PriorityIcon priority={p} />
          {priorityStyles[p].label}
        </SelectItem>
      ))}
    </SelectPill>
  )
}

/**
 * The task's type. Only `choices` are offered (types the task's place in the
 * hierarchy allows, not hidden), though a task keeps the type it has.
 */
export function TypePill({
  types,
  choices,
  value,
  disabled,
  onChange
}: {
  readonly types: ReadonlyArray<TaskType>
  readonly choices: ReadonlyArray<TaskType>
  readonly value: TaskTypeId
  readonly disabled: boolean
  readonly onChange: (typeId: TaskTypeId) => void
}) {
  const current = types.find((t) => t.id === value)
  const palette = current ? colorStyles[current.color] : undefined
  const pillStyle: CSSProperties | undefined = palette
    ? {
        backgroundColor: palette.bg,
        borderColor: `color-mix(in srgb, ${palette.dot} 40%, transparent)`,
        color: palette.fg
      }
    : undefined
  return (
    <SelectPill
      label="Type"
      value={value}
      disabled={disabled}
      onChange={onChange}
      style={pillStyle}
      display={
        <>
          <TaskTypeIcon type={current} decorative />
          {current?.name ?? "Type"}
        </>
      }
    >
      {types
        .filter((t) => t.id === value || choices.some((c) => c.id === t.id))
        .map((type) => (
          <SelectItem key={type.id} value={type.id}>
            <TaskTypeIcon type={type} decorative />
            {type.name}
          </SelectItem>
        ))}
    </SelectPill>
  )
}

/** A popover with a searchable list, opened from a pill. */
function PickerPill({
  label,
  disabled,
  trigger,
  placeholder,
  children
}: {
  readonly label: string
  readonly disabled: boolean
  readonly trigger: ReactNode
  readonly placeholder: string
  readonly children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button type="button" aria-label={label} className={pillClass}>
          {trigger}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command>
          <CommandInput placeholder={placeholder} />
          <CommandList>{children(() => setOpen(false))}</CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function AssigneePill({
  value,
  people,
  disabled,
  onChange
}: {
  readonly value: User | null
  readonly people: ReadonlyArray<User>
  readonly disabled: boolean
  readonly onChange: (userId: UserId | null) => void
}) {
  return (
    <PickerPill
      label="Assignee"
      disabled={disabled}
      placeholder="Assign to…"
      trigger={
        value ? (
          <>
            <UserAvatar name={value.name} image={value.image} className="size-[18px] text-[9px]" />
            {value.name}
          </>
        ) : (
          <>
            <span className="size-[18px] rounded-full border-[1.5px] border-dashed border-[#77767F]" />
            Unassigned
          </>
        )
      }
    >
      {(close) => (
        <>
          <CommandEmpty>Nobody matches.</CommandEmpty>
          <CommandGroup>
            <CommandItem
              value="Unassigned"
              onSelect={() => {
                onChange(null)
                close()
              }}
            >
              <span className="size-[18px] rounded-full border-[1.5px] border-dashed border-[#77767F]" />
              Unassigned
              {value === null && <CheckIcon className="ml-auto" />}
            </CommandItem>
            {people.map((person) => (
              <CommandItem
                key={person.id}
                value={`${person.name} ${person.email}`}
                onSelect={() => {
                  onChange(person.id)
                  close()
                }}
              >
                <UserAvatar
                  name={person.name}
                  image={person.image}
                  className="size-[18px] text-[9px]"
                />
                <span className="truncate">{person.name}</span>
                {value?.id === person.id && <CheckIcon className="ml-auto" />}
              </CommandItem>
            ))}
          </CommandGroup>
        </>
      )}
    </PickerPill>
  )
}

export function DuePill({
  value,
  overdueCategory,
  disabled,
  onChange
}: {
  readonly value: string | null
  readonly overdueCategory: Status["category"] | undefined
  readonly disabled: boolean
  readonly onChange: (date: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const due = value ? dueInfo(value, overdueCategory) : null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label="Due date"
          className={`${pillClass} ${due?.overdue ? "text-destructive" : value ? "" : "text-muted-foreground"}`}
        >
          <CalendarIcon className="size-3.75" />
          {due ? due.text : "Due date"}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-60 flex-col gap-2 p-3">
        <Input
          type="date"
          aria-label="Due date"
          value={value ?? ""}
          onChange={(e) => {
            if (e.target.value) onChange(e.target.value)
          }}
        />
        {value && (
          <Button
            variant="ghost"
            size="sm"
            className="self-start text-muted-foreground"
            onClick={() => {
              onChange(null)
              setOpen(false)
            }}
          >
            Remove due date
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}

export function LabelsPill({
  value,
  labels,
  disabled,
  canCreate,
  onChange,
  onCreate
}: {
  readonly value: ReadonlyArray<LabelId>
  readonly labels: ReadonlyArray<Label>
  readonly disabled: boolean
  readonly canCreate: boolean
  readonly onChange: (labelIds: Array<LabelId>) => void
  readonly onCreate: (name: string, color: Color) => Promise<Label>
}) {
  const [query, setQuery] = useState("")
  const selected = labels.filter((l) => value.includes(l.id))
  const toggle = (id: LabelId) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])
  const exact = labels.some((l) => l.name.toLowerCase() === query.trim().toLowerCase())
  return (
    <Popover onOpenChange={(open) => !open && setQuery("")}>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label="Labels"
          className={`${pillClass} ${selected.length === 0 ? "text-muted-foreground" : ""}`}
        >
          {selected.length === 0 ? (
            <>
              <TagIcon className="size-3.75" />
              Labels
            </>
          ) : (
            selected.map((label) => (
              <span key={label.id} className="flex items-center gap-1.5">
                <ColorDot color={label.color} className="size-[7px]" />
                {label.name}
              </span>
            ))
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command>
          <CommandInput
            placeholder="Find or create a label"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>
              {canCreate ? "Press the button below to create it." : "No labels match."}
            </CommandEmpty>
            <CommandGroup>
              {labels.map((label) => (
                <CommandItem key={label.id} value={label.name} onSelect={() => toggle(label.id)}>
                  <ColorDot color={label.color} className="size-2" />
                  {label.name}
                  {value.includes(label.id) && <CheckIcon className="ml-auto" />}
                </CommandItem>
              ))}
            </CommandGroup>
            {canCreate && query.trim() && !exact && (
              <CommandGroup forceMount>
                <CommandItem
                  forceMount
                  value={`+create ${query}`}
                  onSelect={async () => {
                    // New labels take the next palette color, so neighbours differ.
                    const color = Colors[labels.length % Colors.length] ?? "gray"
                    const label = await onCreate(query.trim(), color)
                    onChange([...value, label.id])
                    setQuery("")
                  }}
                >
                  <PlusIcon />
                  Create “{query.trim()}”
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** "Part of …": the epic a task belongs to, or the task a subtask belongs to. */
export function ParentPicker({
  level,
  parent,
  candidates,
  types,
  disabled,
  onChange
}: {
  readonly level: TaskLevel
  readonly parent: { readonly key: string; readonly title: string } | null
  readonly candidates: ReadonlyArray<TaskSummary>
  readonly types: ReadonlyMap<string, TaskType>
  readonly disabled: boolean
  readonly onChange: (parentId: TaskId | null) => void
}) {
  const [open, setOpen] = useState(false)
  if (level === "epic") return null
  const kind = level === "standard" ? "epic" : "task"
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          className="self-start text-left text-muted-foreground hover:text-foreground disabled:hover:text-muted-foreground"
        >
          {parent ? (
            <>
              Part of <span className="tabular-nums">{parent.key}</span> {parent.title}
            </>
          ) : disabled ? null : (
            `Add to ${kind === "epic" ? "an epic" : "a task"}`
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <Command>
          <CommandInput placeholder={`Find ${kind === "epic" ? "an epic" : "a task"}`} />
          <CommandList>
            <CommandEmpty>No {kind}s match.</CommandEmpty>
            <CommandGroup>
              {level === "standard" && parent && (
                <CommandItem
                  value="+none"
                  onSelect={() => {
                    onChange(null)
                    setOpen(false)
                  }}
                >
                  Not part of an epic
                </CommandItem>
              )}
              {candidates.map((candidate) => (
                <CommandItem
                  key={candidate.id}
                  value={`${candidate.key} ${candidate.title}`}
                  onSelect={() => {
                    onChange(candidate.id)
                    setOpen(false)
                  }}
                >
                  <TaskTypeIcon type={types.get(candidate.typeId)} />
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {candidate.key}
                  </span>
                  <span className="truncate">{candidate.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** A label as a colored chip (used where labels are listed, e.g. settings). */
export function LabelChip({ label }: { readonly label: Label }) {
  const { fg, bg } = colorStyles[label.color]
  return (
    <span
      className="inline-flex h-5 items-center rounded-full px-2 text-xs font-medium"
      style={{ color: fg, background: bg }}
    >
      {label.name}
    </span>
  )
}
