import type { User } from "@tasuki/domain/Auth"
import type { Label, Status } from "@tasuki/domain/Statuses"
import type { TaskType } from "@tasuki/domain/TaskTypes"
import { Button } from "@tasuki/ui/components/button"
import { Input } from "@tasuki/ui/components/input"
import { Popover, PopoverContent, PopoverTrigger } from "@tasuki/ui/components/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@tasuki/ui/components/select"
import { ListFilterIcon, SearchIcon, XIcon } from "lucide-react"
import type { ReactNode } from "react"
import type { TaskFilterValues } from "../../lib/tasks.ts"
import { TaskTypeIcon } from "./icons.tsx"

/** Select value for "no filter"; Radix Select can't use an empty string. */
const any = "+any"

/** The Filter button and its popover: search plus status, assignee, label and type. */
export function TaskFilters({
  filters,
  statuses,
  labels,
  types,
  people,
  onChange
}: {
  readonly filters: TaskFilterValues
  readonly statuses: ReadonlyArray<Status>
  readonly labels: ReadonlyArray<Label>
  readonly types: ReadonlyArray<TaskType>
  readonly people: ReadonlyArray<User>
  readonly onChange: (filters: TaskFilterValues) => void
}) {
  const set = (key: keyof TaskFilterValues, value: string) => {
    const { [key]: _, ...rest } = filters
    onChange(value === any || value === "" ? rest : { ...rest, [key]: value })
  }
  const row = (label: string, key: keyof TaskFilterValues, options: ReactNode) => (
    <div className="flex items-center gap-2.5">
      <span aria-hidden="true" className="w-[68px] shrink-0 text-muted-foreground">
        {label}
      </span>
      <Select value={filters[key] ?? any} onValueChange={(value) => set(key, value)}>
        <SelectTrigger aria-label={`Filter by ${label.toLowerCase()}`} className="min-w-0 flex-1">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={any}>Any</SelectItem>
          {options}
        </SelectContent>
      </Select>
    </div>
  )

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" className="text-muted-foreground">
          <ListFilterIcon />
          Filter
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-75 flex-col gap-2 p-3">
        <div className="flex h-7.5 items-center gap-2 rounded-md border border-input px-2.5 text-muted-foreground">
          <SearchIcon className="size-3.75" />
          <Input
            aria-label="Search tasks"
            placeholder="Find a task"
            value={filters.q ?? ""}
            onChange={(e) => set("q", e.target.value)}
            className="h-7 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
        </div>
        {row(
          "Status",
          "status",
          statuses.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {s.name}
            </SelectItem>
          ))
        )}
        {row(
          "Assignee",
          "assignee",
          <>
            {people.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
            <SelectItem value="none">Unassigned</SelectItem>
          </>
        )}
        {row(
          "Label",
          "label",
          labels.map((l) => (
            <SelectItem key={l.id} value={l.id}>
              {l.name}
            </SelectItem>
          ))
        )}
        {row(
          "Type",
          "type",
          types.map((type) => (
            <SelectItem key={type.id} value={type.id}>
              <TaskTypeIcon type={type} />
              {type.name}
            </SelectItem>
          ))
        )}
      </PopoverContent>
    </Popover>
  )
}

/** The active filters as removable chips, with "Clear all". Nothing when no filter is on. */
export function FilterChips({
  filters,
  statuses,
  labels,
  types,
  people,
  onChange
}: {
  readonly filters: TaskFilterValues
  readonly statuses: ReadonlyArray<Status>
  readonly labels: ReadonlyArray<Label>
  readonly types: ReadonlyArray<TaskType>
  readonly people: ReadonlyArray<User>
  readonly onChange: (filters: TaskFilterValues) => void
}) {
  const chips: Array<{ key: keyof TaskFilterValues; text: string }> = []
  if (filters.q?.trim()) chips.push({ key: "q", text: `“${filters.q.trim()}”` })
  if (filters.status) {
    chips.push({
      key: "status",
      text: statuses.find((s) => s.id === filters.status)?.name ?? "Status"
    })
  }
  if (filters.assignee) {
    chips.push({
      key: "assignee",
      text:
        filters.assignee === "none"
          ? "Unassigned"
          : (people.find((p) => p.id === filters.assignee)?.name ?? "Assignee")
    })
  }
  if (filters.label) {
    chips.push({ key: "label", text: labels.find((l) => l.id === filters.label)?.name ?? "Label" })
  }
  if (filters.type) {
    chips.push({ key: "type", text: types.find((t) => t.id === filters.type)?.name ?? "Type" })
  }
  if (chips.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b px-3.5 py-2">
      {chips.map((chip) => (
        <button
          key={chip.key}
          type="button"
          aria-label={`Remove filter ${chip.text}`}
          onClick={() => {
            const { [chip.key]: _, ...rest } = filters
            onChange(rest)
          }}
          className="flex h-6 items-center gap-1.5 rounded-md border border-input px-2 text-xs hover:bg-accent"
        >
          {chip.text}
          <XIcon className="size-3" />
        </button>
      ))}
      <Button
        variant="ghost"
        size="xs"
        className="text-muted-foreground"
        onClick={() => onChange({})}
      >
        Clear all
      </Button>
    </div>
  )
}
