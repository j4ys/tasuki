import { MaxAttachmentSizeBytes } from "@tasuki/domain/Attachments"
import type { User, UserId } from "@tasuki/domain/Auth"
import type { Board } from "@tasuki/domain/Boards"
import type { LabelId, StatusId, TaskId, TaskTypeId } from "@tasuki/domain/Ids"
import { type Color, Colors, type Label, type Status } from "@tasuki/domain/Statuses"
import {
  type CreateTask,
  Priorities,
  type Priority,
  type RichText,
  type TaskDetail,
  type TaskSummary
} from "@tasuki/domain/Tasks"
import type { TaskLevel, TaskType } from "@tasuki/domain/TaskTypes"
import { Button } from "@tasuki/ui/components/button"
import { Checkbox } from "@tasuki/ui/components/checkbox"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from "@tasuki/ui/components/command"
import { FieldError } from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import { Popover, PopoverContent, PopoverTrigger } from "@tasuki/ui/components/popover"
import { Select, SelectContent, SelectItem, SelectTrigger } from "@tasuki/ui/components/select"
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PaperclipIcon,
  PlusIcon,
  SquareKanbanIcon,
  UploadIcon,
  XIcon
} from "lucide-react"
import {
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react"
import { formatBytes } from "../../lib/collaboration.ts"
import { colorNames, colorStyles, priorityStyles } from "../../lib/tasks.ts"
import { UserAvatar } from "../UserAvatar.tsx"
import { ColorDot, PriorityIcon, StatusIcon, TaskTypeIcon } from "./icons.tsx"
import { type PastedImageResult, RichTextEditor } from "./RichTextEditor.tsx"

export interface PendingAttachment {
  readonly id: string
  readonly file: File
  readonly previewUrl: string | null
}

const levelOrder: Record<TaskLevel, number> = { standard: 0, epic: 1, subtask: 2 }

/** Visible task types ordered standard → epic → subtask, keeping board order within each level. */
export const orderVisibleTypes = (types: ReadonlyArray<TaskType>): Array<TaskType> =>
  types
    .filter((t) => !t.hidden)
    .sort((a, b) => levelOrder[a.level] - levelOrder[b.level] || a.position - b.position)

/** Tasks on the board whose type is allowed to contain `childTypeId` by the board's hierarchy. */
export const eligibleParents = (
  tasks: ReadonlyArray<TaskSummary>,
  types: ReadonlyMap<string, TaskType>,
  childTypeId: TaskTypeId | undefined
): Array<TaskSummary> => {
  if (!childTypeId) return []
  return tasks.filter((task) => types.get(task.typeId)?.childTypeIds.includes(childTypeId) ?? false)
}

/** Matches `<SelectTrigger className="w-full">` so searchable pickers sit cleanly beside selects. */
const fieldTriggerClass =
  "flex h-7.5 w-full items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-1 text-left text-sm shadow-xs transition-[color,box-shadow] outline-none hover:bg-accent/50 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:bg-input/50"

export interface CreateTaskFormProps {
  readonly board: Board
  readonly reporter: User | null
  readonly statuses: ReadonlyArray<Status>
  readonly types: ReadonlyArray<TaskType>
  readonly labels: ReadonlyArray<Label>
  readonly tasks: ReadonlyArray<TaskSummary>
  readonly people: ReadonlyArray<User>
  readonly initialStatusId?: StatusId | undefined
  readonly initialTypeId?: TaskTypeId | undefined
  readonly initialParentId?: TaskId | undefined
  readonly pending: boolean
  readonly error: string | null
  readonly onSubmit: (
    input: CreateTask,
    attachments: ReadonlyArray<PendingAttachment>
  ) => Promise<TaskDetail>
  readonly onCreateLabel: (name: string, color: Color) => Promise<Label>
  readonly onCancel: () => void
  readonly onCreated: (task: TaskDetail) => void
  readonly onOpenTask: (key: string) => void
}

/**
 * Full-page task composer: task type selector, title, rich-text description,
 * properties sidebar (status, assignee, priority, due date, parent, labels),
 * and "Create another after this" workflow.
 */
export function CreateTaskForm({
  board,
  reporter,
  statuses,
  types,
  labels,
  tasks,
  people,
  initialStatusId,
  initialTypeId,
  initialParentId,
  pending,
  error,
  onSubmit,
  onCreateLabel,
  onCancel,
  onCreated,
  onOpenTask
}: CreateTaskFormProps) {
  const visibleTypes = useMemo(() => orderVisibleTypes(types), [types])
  const typeMap = useMemo(() => new Map(types.map((t) => [t.id as string, t])), [types])

  const defaultType =
    (initialTypeId ? visibleTypes.find((t) => t.id === initialTypeId) : undefined) ??
    visibleTypes.find((t) => t.level === "standard") ??
    visibleTypes[0]
  const defaultStatus =
    (initialStatusId ? statuses.find((s) => s.id === initialStatusId) : undefined) ?? statuses[0]

  const [typeId, setTypeId] = useState<TaskTypeId | undefined>(initialTypeId)
  const [statusId, setStatusId] = useState<StatusId | undefined>(initialStatusId)
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState<RichText | null>(null)
  const [editorResetKey, setEditorResetKey] = useState(0)
  const [assigneeId, setAssigneeId] = useState<UserId | null>(null)
  const [priority, setPriority] = useState<Priority>("medium")
  const [dueDate, setDueDate] = useState("")
  const [parentId, setParentId] = useState<TaskId | null>(initialParentId ?? null)
  const [labelIds, setLabelIds] = useState<Array<LabelId>>([])
  const [createAnother, setCreateAnother] = useState(false)
  const [lastCreated, setLastCreated] = useState<{ key: string; title: string } | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [pendingFiles, setPendingFiles] = useState<Array<PendingAttachment>>([])
  const [draggingFiles, setDraggingFiles] = useState(false)

  const titleRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const focusEditorRef = useRef<(() => void) | null>(null)
  const submittingRef = useRef(false)
  const pendingFilesRef = useRef(pendingFiles)
  pendingFilesRef.current = pendingFiles

  useEffect(() => {
    titleRef.current?.focus()
    return () => {
      for (const item of pendingFilesRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
      }
    }
  }, [])

  const chosenType = visibleTypes.find((t) => t.id === typeId) ?? defaultType
  const chosenStatus = statuses.find((s) => s.id === statusId) ?? defaultStatus
  const canAssign = board.permissions.includes("task:assign")
  const canUpload = board.permissions.includes("attachment:upload")

  const stageFiles = (files: ReadonlyArray<File>): Array<PendingAttachment> => {
    const added: Array<PendingAttachment> = []
    for (const file of files) {
      if (file.size === 0) {
        setValidationError(`"${file.name}" is empty.`)
        continue
      }
      if (file.size > MaxAttachmentSizeBytes) {
        setValidationError(`"${file.name}" is larger than 25 MB.`)
        continue
      }
      const id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`
      const previewUrl =
        file.type.startsWith("image/") && typeof URL.createObjectURL === "function"
          ? URL.createObjectURL(file)
          : null
      added.push({ id, file, previewUrl })
    }
    if (added.length > 0) {
      setValidationError(null)
      setPendingFiles((prev) => [...prev, ...added])
    }
    if (fileInputRef.current) fileInputRef.current.value = ""
    return added
  }

  const removePendingFile = (id: string) => {
    setPendingFiles((prev) => {
      const target = prev.find((item) => item.id === id)
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
      return prev.filter((item) => item.id !== id)
    })
  }

  const handlePasteImage = canUpload
    ? async (file: File): Promise<PastedImageResult> => {
        const [staged] = stageFiles([file])
        if (!staged) throw new Error("Couldn't attach pasted image.")
        return {
          pendingId: staged.id,
          ...(staged.previewUrl ? { previewUrl: staged.previewUrl } : {}),
          alt: staged.file.name
        }
      }
    : undefined

  const parentCandidates = useMemo(
    () => eligibleParents(tasks, typeMap, chosenType?.id),
    [tasks, typeMap, chosenType?.id]
  )
  // Ignore a stale parentId if the board's tasks or selected type don't allow it.
  const selectedParent = useMemo(
    () => (parentId ? (parentCandidates.find((t) => t.id === parentId) ?? null) : null),
    [parentCandidates, parentId]
  )
  const selectedAssignee = useMemo(
    () => (assigneeId ? (people.find((p) => p.id === assigneeId) ?? null) : null),
    [people, assigneeId]
  )

  const needsParent = chosenType?.level === "subtask"
  const canSubmit =
    title.trim().length > 0 &&
    chosenStatus !== undefined &&
    chosenType !== undefined &&
    (!needsParent || selectedParent !== null)

  const selectType = (next: TaskType) => {
    setTypeId(next.id)
    setValidationError(null)
    if (next.level === "epic") {
      setParentId(null)
    } else if (parentId) {
      const currentParent = tasks.find((t) => t.id === parentId)
      const allowed = currentParent
        ? (typeMap.get(currentParent.typeId)?.childTypeIds.includes(next.id) ?? false)
        : false
      if (!allowed) setParentId(null)
    }
  }

  const toggleLabel = (id: LabelId) => {
    setLabelIds((prev) => (prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]))
  }

  const submitTask = async () => {
    if (pending || submittingRef.current) return
    const trimmed = title.trim()
    if (!trimmed) {
      setValidationError("Enter a title for the task.")
      titleRef.current?.focus()
      return
    }
    if (needsParent && !selectedParent) {
      setValidationError("A subtask needs a parent task.")
      return
    }
    setValidationError(null)
    submittingRef.current = true

    const payload: CreateTask = {
      title: trimmed,
      ...(chosenType ? { typeId: chosenType.id } : {}),
      ...(chosenStatus ? { statusId: chosenStatus.id } : {}),
      ...(selectedParent ? { parentId: selectedParent.id } : {}),
      ...(canAssign && selectedAssignee ? { assigneeId: selectedAssignee.id } : {}),
      priority,
      ...(dueDate ? { dueDate } : {}),
      ...(labelIds.length > 0 ? { labelIds } : {}),
      ...(description ? { description } : {})
    }

    try {
      const created = await onSubmit(payload, pendingFiles)
      for (const item of pendingFiles) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
      }
      if (createAnother) {
        setLastCreated({ key: created.key, title: created.title })
        setTitle("")
        setDescription(null)
        setPendingFiles([])
        setEditorResetKey((k) => k + 1)
        // Keep type, status, parent, priority, assignee, labels for fast batch entry.
        titleRef.current?.focus()
      } else {
        onCreated(created)
      }
    } catch {
      // Server error is surfaced via `error` prop from mutation state.
    } finally {
      submittingRef.current = false
    }
  }

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submitTask()
  }

  const handleFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault()
      void submitTask()
    }
  }

  const isMac =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform ?? "")

  return (
    <form
      onSubmit={handleFormSubmit}
      onKeyDown={handleFormKeyDown}
      className="flex min-h-0 flex-1 flex-col"
    >
      {/* Top breadcrumb header */}
      <header className="flex min-h-[46px] shrink-0 items-center justify-between gap-2 border-b px-4">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
          <button
            type="button"
            onClick={onCancel}
            className="flex min-w-0 items-center gap-1.5 font-medium text-muted-foreground hover:text-foreground"
          >
            <SquareKanbanIcon className="size-3.75 shrink-0" />
            <span className="truncate">{board.name}</span>
          </button>
          <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-medium text-foreground">New task</span>
        </nav>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close"
          className="text-muted-foreground"
          onClick={onCancel}
        >
          <XIcon />
        </Button>
      </header>

      {/* Main split body: editor on left, properties sidebar on right */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        {/* Left column: type pills, title, rich-text description */}
        <div className="flex-1 overflow-y-auto px-6 py-7 sm:px-10 lg:px-12">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
            {visibleTypes.length > 0 && (
              <fieldset
                aria-label="Task type"
                className="inline-flex w-fit flex-wrap items-center gap-0.5 rounded-full border border-border bg-muted/50 p-1"
              >
                {visibleTypes.map((type) => {
                  const active = chosenType?.id === type.id
                  return (
                    <button
                      key={type.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => selectType(type)}
                      className={`flex h-6.5 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors ${
                        active
                          ? "bg-secondary text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <span aria-hidden="true">
                        <TaskTypeIcon type={type} className="size-3.25" />
                      </span>
                      {type.name}
                    </button>
                  )
                })}
              </fieldset>
            )}

            <input
              ref={titleRef}
              type="text"
              aria-label="Title"
              placeholder="What needs doing?"
              maxLength={200}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                if (validationError) setValidationError(null)
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault()
                  focusEditorRef.current?.()
                }
              }}
              className="w-full bg-transparent text-2xl font-semibold tracking-tight text-foreground placeholder:text-muted-foreground/50 outline-none"
            />

            <RichTextEditor
              onChange={setDescription}
              resetKey={editorResetKey}
              onSubmitShortcut={() => void submitTask()}
              onPasteImage={handlePasteImage}
              focusRef={focusEditorRef}
              placeholder="Add a description…"
            />

            {canUpload && (
              <div className="flex flex-col gap-2">
                {pendingFiles.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-2 rounded-lg border border-border bg-card/50 px-3 py-2"
                  >
                    <PaperclipIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {item.file.name}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {formatBytes(item.file.size)}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Remove ${item.file.name}`}
                      className="text-muted-foreground"
                      onClick={() => removePendingFile(item.id)}
                    >
                      <XIcon />
                    </Button>
                  </div>
                ))}
                {/* biome-ignore lint/a11y/noStaticElementInteractions: dropzone wraps an accessible browse button */}
                <div
                  onDragOver={(e: DragEvent<HTMLDivElement>) => {
                    e.preventDefault()
                    setDraggingFiles(true)
                  }}
                  onDragLeave={() => setDraggingFiles(false)}
                  onDrop={(e: DragEvent<HTMLDivElement>) => {
                    e.preventDefault()
                    setDraggingFiles(false)
                    stageFiles(Array.from(e.dataTransfer.files))
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 py-3 text-xs text-muted-foreground transition-colors ${
                    draggingFiles ? "border-primary bg-selected/50 text-foreground" : "border-input"
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="sr-only"
                    aria-label="Attach files"
                    onChange={(e) => stageFiles(Array.from(e.target.files ?? []))}
                  />
                  <UploadIcon className="size-3.5" />
                  <span>Drop files here or</span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="font-medium text-primary hover:underline"
                  >
                    browse
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right column: properties sidebar */}
        <aside
          aria-label="Task properties"
          className="flex w-full shrink-0 flex-col border-t bg-background px-5 py-5 lg:w-76 lg:overflow-y-auto lg:border-t-0 lg:border-l"
        >
          <div className="flex flex-col gap-4">
            {/* Status */}
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="new-task-status"
                className="text-xs font-medium text-muted-foreground"
              >
                Status
              </label>
              <Select
                value={chosenStatus?.id ?? ""}
                onValueChange={(value) => setStatusId(value as StatusId)}
              >
                <SelectTrigger id="new-task-status" aria-label="Status" className="w-full">
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    {chosenStatus ? (
                      <>
                        <StatusIcon color={chosenStatus.color} category={chosenStatus.category} />
                        <span className="truncate">{chosenStatus.name}</span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">Loading…</span>
                    )}
                  </span>
                </SelectTrigger>
                <SelectContent position="popper" align="start">
                  {statuses.map((status) => (
                    <SelectItem key={status.id} value={status.id}>
                      <StatusIcon color={status.color} category={status.category} />
                      {status.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Assignee */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Assignee</span>
              <AssigneeField
                value={selectedAssignee}
                people={people}
                disabled={!canAssign}
                onChange={setAssigneeId}
              />
              {!canAssign && (
                <p className="text-xs text-muted-foreground">
                  You don't have permission to assign tasks.
                </p>
              )}
            </div>

            {/* Priority */}
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="new-task-priority"
                className="text-xs font-medium text-muted-foreground"
              >
                Priority
              </label>
              <Select value={priority} onValueChange={(value) => setPriority(value as Priority)}>
                <SelectTrigger id="new-task-priority" aria-label="Priority" className="w-full">
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    <PriorityIcon priority={priority} />
                    <span>{priorityStyles[priority].label}</span>
                  </span>
                </SelectTrigger>
                <SelectContent position="popper" align="start">
                  {Priorities.map((p) => (
                    <SelectItem key={p} value={p}>
                      <PriorityIcon priority={p} />
                      {priorityStyles[p].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Due date */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="new-task-due" className="text-xs font-medium text-muted-foreground">
                  Due date
                </label>
                {dueDate && (
                  <button
                    type="button"
                    onClick={() => setDueDate("")}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    Clear
                  </button>
                )}
              </div>
              <Input
                id="new-task-due"
                type="date"
                aria-label="Due date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>

            {/* Parent (Epic for standard tasks, Parent task for subtasks) */}
            {chosenType && chosenType.level !== "epic" && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    {chosenType.level === "standard" ? "Epic" : "Parent task"}
                    {needsParent && <span className="ml-1 text-destructive">*</span>}
                  </span>
                  {selectedParent && chosenType.level === "standard" && (
                    <button
                      type="button"
                      onClick={() => setParentId(null)}
                      className="text-xs text-muted-foreground hover:text-foreground"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <ParentField
                  level={chosenType.level}
                  value={selectedParent}
                  candidates={parentCandidates}
                  types={typeMap}
                  onChange={(id) => {
                    setParentId(id)
                    if (validationError) setValidationError(null)
                  }}
                />
                {needsParent && parentCandidates.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    No eligible parent tasks on this board yet.
                  </p>
                )}
              </div>
            )}

            {/* Labels */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">Labels</span>
                <CreateLabelPopover
                  existing={labels}
                  onCreate={async (name, color) => {
                    const created = await onCreateLabel(name, color)
                    setLabelIds((prev) =>
                      prev.includes(created.id) ? prev : [...prev, created.id]
                    )
                  }}
                />
              </div>
              {labels.length === 0 ? (
                <p className="text-xs text-muted-foreground">No labels on this board yet.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {labels.map((label) => {
                    const selected = labelIds.includes(label.id)
                    const palette = colorStyles[label.color]
                    return (
                      <button
                        key={label.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleLabel(label.id)}
                        style={
                          selected
                            ? {
                                backgroundColor: palette.bg,
                                borderColor: palette.fg,
                                color: palette.fg
                              }
                            : undefined
                        }
                        className={`inline-flex h-6.5 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors ${
                          selected
                            ? ""
                            : "border-border bg-muted/40 text-muted-foreground hover:border-input hover:text-foreground"
                        }`}
                      >
                        <ColorDot color={label.color} className="size-1.5" />
                        {label.name}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          <p className="mt-auto pt-8 text-xs leading-relaxed text-muted-foreground">
            {reporter ? `Reporter: ${reporter.name}. ` : ""}
            The new task gets the next number on this board.
          </p>
        </aside>
      </div>

      {/* Bottom action footer */}
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t bg-background px-6 py-3">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <Checkbox
              id="create-another"
              checked={createAnother}
              onCheckedChange={(checked) => setCreateAnother(checked === true)}
            />
            <label
              htmlFor="create-another"
              className="cursor-pointer text-sm text-muted-foreground select-none hover:text-foreground"
            >
              Create another after this
            </label>
          </div>
          {lastCreated && (
            <span className="text-xs text-muted-foreground">
              Created{" "}
              <button
                type="button"
                onClick={() => onOpenTask(lastCreated.key)}
                className="font-medium text-foreground underline underline-offset-2 hover:text-primary"
              >
                {lastCreated.key}
              </button>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          {(validationError || error) && (
            <FieldError className="mr-1">{validationError ?? error}</FieldError>
          )}
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={!canSubmit} loading={pending}>
            {pending ? (
              "Creating…"
            ) : (
              <>
                Create task
                <kbd className="ml-1 font-sans text-[11px] font-medium opacity-75">
                  {isMac ? "⌘↵" : "Ctrl↵"}
                </kbd>
              </>
            )}
          </Button>
        </div>
      </footer>
    </form>
  )
}

function AssigneeField({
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
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button type="button" aria-label="Assignee" className={fieldTriggerClass}>
          <span className="flex min-w-0 items-center gap-2 truncate">
            {value ? (
              <>
                <UserAvatar
                  name={value.name}
                  image={value.image}
                  className="size-[18px] text-[9px]"
                />
                <span className="truncate">{value.name}</span>
              </>
            ) : (
              <>
                <span className="size-[18px] shrink-0 rounded-full border-[1.5px] border-dashed border-[#77767F]" />
                <span className="text-muted-foreground">Unassigned</span>
              </>
            )}
          </span>
          <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-60 p-0">
        <Command>
          <CommandInput placeholder="Assign to…" />
          <CommandList>
            <CommandEmpty>Nobody matches.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="Unassigned"
                onSelect={() => {
                  onChange(null)
                  setOpen(false)
                }}
              >
                <span className="size-[18px] shrink-0 rounded-full border-[1.5px] border-dashed border-[#77767F]" />
                Unassigned
                {value === null && <CheckIcon className="ml-auto" />}
              </CommandItem>
              {people.map((person) => (
                <CommandItem
                  key={person.id}
                  value={`${person.name} ${person.email}`}
                  onSelect={() => {
                    onChange(person.id)
                    setOpen(false)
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
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function ParentField({
  level,
  value,
  candidates,
  types,
  onChange
}: {
  readonly level: Exclude<TaskLevel, "epic">
  readonly value: TaskSummary | null
  readonly candidates: ReadonlyArray<TaskSummary>
  readonly types: ReadonlyMap<string, TaskType>
  readonly onChange: (parentId: TaskId | null) => void
}) {
  const [open, setOpen] = useState(false)
  const kind = level === "standard" ? "epic" : "task"
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={candidates.length === 0 && value === null}>
        <button
          type="button"
          aria-label={level === "standard" ? "Epic" : "Parent task"}
          className={fieldTriggerClass}
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            {value ? (
              <>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {value.key}
                </span>
                <span className="truncate">{value.title}</span>
              </>
            ) : (
              <span className="text-muted-foreground">
                {level === "standard" ? "No epic" : "Choose a parent task…"}
              </span>
            )}
          </span>
          <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0">
        <Command>
          <CommandInput placeholder={`Find ${kind === "epic" ? "an epic" : "a task"}…`} />
          <CommandList>
            <CommandEmpty>No {kind}s match.</CommandEmpty>
            <CommandGroup>
              {level === "standard" && (
                <CommandItem
                  value="+none No epic"
                  onSelect={() => {
                    onChange(null)
                    setOpen(false)
                  }}
                >
                  <span className="text-muted-foreground">No epic</span>
                  {value === null && <CheckIcon className="ml-auto" />}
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
                  {value?.id === candidate.id && <CheckIcon className="ml-auto" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function CreateLabelPopover({
  existing,
  onCreate
}: {
  readonly existing: ReadonlyArray<Label>
  readonly onCreate: (name: string, color: Color) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [color, setColor] = useState<Color>(() => Colors[existing.length % Colors.length] ?? "blue")
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed || saving) return
    if (existing.some((l) => l.name.toLowerCase() === trimmed.toLowerCase())) {
      setErr("A label with that name already exists.")
      return
    }
    setSaving(true)
    setErr(null)
    try {
      await onCreate(trimmed, color)
      setName("")
      setColor(Colors[(existing.length + 1) % Colors.length] ?? "blue")
      setOpen(false)
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't create label.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          setColor(Colors[existing.length % Colors.length] ?? "blue")
          setErr(null)
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <PlusIcon className="size-3" />
          New
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-60 flex-col gap-3 p-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="new-label-name" className="text-xs font-medium text-muted-foreground">
            New label
          </label>
          <Input
            id="new-label-name"
            placeholder="Label name"
            maxLength={40}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setErr(null)
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                e.stopPropagation()
                void submit()
              }
            }}
          />
        </div>
        <fieldset className="flex flex-wrap gap-1.5" aria-label="Label color">
          {Colors.map((c) => {
            const active = color === c
            return (
              <button
                key={c}
                type="button"
                aria-pressed={active}
                aria-label={colorNames[c]}
                onClick={() => setColor(c)}
                className={`flex size-5 items-center justify-center rounded-full border transition-transform ${
                  active ? "scale-110 border-foreground" : "border-transparent hover:scale-105"
                }`}
                style={{ backgroundColor: colorStyles[c].bg }}
              >
                <ColorDot color={c} className="size-2.5" />
              </button>
            )
          })}
        </fieldset>
        {err && <FieldError>{err}</FieldError>}
        <div className="flex justify-end gap-1.5">
          <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!name.trim()}
            loading={saving}
            onClick={() => void submit()}
          >
            {saving ? "Adding…" : "Add label"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
