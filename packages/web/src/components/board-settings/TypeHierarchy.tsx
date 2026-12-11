import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Board } from "@tasuki/domain/Boards"
import type { TaskTypeId } from "@tasuki/domain/Ids"
import type { TaskLevel, TaskType } from "@tasuki/domain/TaskTypes"
import { Button } from "@tasuki/ui/components/button"
import { Checkbox } from "@tasuki/ui/components/checkbox"
import { FieldError } from "@tasuki/ui/components/field"
import { Popover, PopoverContent, PopoverTrigger } from "@tasuki/ui/components/popover"
import { TriangleAlertIcon } from "lucide-react"
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useLayoutEffect,
  useRef,
  useState
} from "react"
import { callApi } from "../../lib/api.ts"
import { errorMessage } from "../../lib/errors.ts"
import { boardTasksKey, colorStyles, levelNames, taskTypesQuery } from "../../lib/tasks.ts"
import { TaskTypeIcon } from "../tasks/icons.tsx"

const levels: ReadonlyArray<TaskLevel> = ["epic", "standard", "subtask"]
const childLevel: Partial<Record<TaskLevel, TaskLevel>> = { epic: "standard", standard: "subtask" }

interface Point {
  readonly x: number
  readonly y: number
}
interface Edge {
  readonly parent: TaskType
  readonly child: TaskType
  readonly from: Point
  readonly to: Point
}

/** A smooth downward curve from a parent's bottom edge to a child's top edge. */
const curve = (from: Point, to: Point) => {
  const bend = Math.max(24, (to.y - from.y) / 2)
  return `M ${from.x} ${from.y} C ${from.x} ${from.y + bend}, ${to.x} ${to.y - bend}, ${to.x} ${to.y}`
}

/**
 * The board's type hierarchy as a diagram, shown in the Types tab: an arrow
 * from one type to another means tasks of the first can contain tasks of the
 * second. Admins drag from a type's handle to a type one level down to allow
 * it, and click an arrow to remove it; each type's "Contains" menu does the
 * same from the keyboard.
 */
export function TypeHierarchy({ board }: { readonly board: Board }) {
  const queryClient = useQueryClient()
  const types = useQuery(taskTypesQuery(board.id))
  const editable = board.permissions.includes("board:manage_types")
  const all = types.data ?? []
  const byId = new Map(all.map((t) => [t.id as string, t]))

  const setChildren = useMutation({
    mutationFn: (input: { typeId: TaskTypeId; childTypeIds: ReadonlyArray<TaskTypeId> }) =>
      callApi((client) =>
        client.taskTypes.setChildren({
          params: { boardId: board.id, typeId: input.typeId },
          payload: { childTypeIds: [...input.childTypeIds] }
        })
      ),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: taskTypesQuery(board.id).queryKey }),
        queryClient.invalidateQueries({ queryKey: boardTasksKey(board.id) })
      ])
  })
  const toggle = (parent: TaskType, child: TaskType, allowed: boolean) =>
    setChildren.mutate({
      typeId: parent.id,
      childTypeIds: allowed
        ? [...parent.childTypeIds, child.id]
        : parent.childTypeIds.filter((id) => id !== child.id)
    })

  // Node positions, measured after layout, for drawing the arrows.
  const canvas = useRef<HTMLDivElement>(null)
  const nodes = useRef(new Map<string, HTMLElement>())
  const [rects, setRects] = useState<ReadonlyMap<string, DOMRect>>(new Map())
  const measure = useCallback(() => {
    const el = canvas.current
    const box = el?.getBoundingClientRect()
    if (!el || !box) return
    // Relative to the canvas content, so the arrows stay put when it scrolls.
    const next = new Map<string, DOMRect>()
    for (const [id, node] of nodes.current) {
      const r = node.getBoundingClientRect()
      next.set(
        id,
        new DOMRect(
          r.left - box.left + el.scrollLeft,
          r.top - box.top + el.scrollTop,
          r.width,
          r.height
        )
      )
    }
    setRects(next)
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure whenever the types change
  useLayoutEffect(() => {
    measure()
    const observer = new ResizeObserver(measure)
    if (canvas.current) observer.observe(canvas.current)
    return () => observer.disconnect()
  }, [measure, types.data])

  const edges: Array<Edge> = []
  for (const parent of all) {
    const p = rects.get(parent.id)
    for (const childId of parent.childTypeIds) {
      const child = byId.get(childId)
      const c = rects.get(childId)
      if (!child || !p || !c) continue
      edges.push({
        parent,
        child,
        from: { x: p.x + p.width / 2, y: p.y + p.height },
        to: { x: c.x + c.width / 2, y: c.y }
      })
    }
  }

  // Dragging a new arrow from a parent's handle.
  const [drag, setDrag] = useState<{ parent: TaskType; from: Point; to: Point } | null>(null)
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null)
  const startDrag = (parent: TaskType, event: ReactPointerEvent) => {
    const box = canvas.current?.getBoundingClientRect()
    const r = rects.get(parent.id)
    if (!box || !r) return
    event.preventDefault()
    const from = { x: r.x + r.width / 2, y: r.y + r.height }
    setDrag({ parent, from, to: from })
    const scroll = { x: canvas.current?.scrollLeft ?? 0, y: canvas.current?.scrollTop ?? 0 }
    const move = (e: PointerEvent) =>
      setDrag(
        (d) =>
          d && {
            ...d,
            to: { x: e.clientX - box.left + scroll.x, y: e.clientY - box.top + scroll.y }
          }
      )
    const up = (e: PointerEvent) => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      setDrag(null)
      const target = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>("[data-type-id]")?.dataset.typeId
      const child = target ? byId.get(target) : undefined
      if (
        child &&
        child.level === childLevel[parent.level] &&
        !parent.childTypeIds.includes(child.id)
      ) {
        toggle(parent, child, true)
      }
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  const contained = new Set(all.flatMap((t) => t.childTypeIds))
  const unusable = all.filter((t) => t.level === "subtask" && !contained.has(t.id) && !t.hidden)
  const loose = all.filter((t) => t.level === "standard" && !contained.has(t.id) && !t.hidden)

  return (
    <section aria-labelledby="hierarchy-heading" className="space-y-3 border-t pt-6">
      <h3 id="hierarchy-heading" className="font-semibold">
        Hierarchy
      </h3>
      <p className="text-muted-foreground">
        An arrow means tasks of one type can contain tasks of the other.
        {editable
          ? " Drag from the handle under a type to a type below it to allow it; click an arrow to remove it. Tasks already in place keep their parent."
          : " Board Admins can change it."}
      </p>

      <div
        ref={canvas}
        className={`relative overflow-x-auto rounded-xl border bg-muted/40 px-6 py-8 ${drag ? "cursor-grabbing select-none" : ""}`}
      >
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full overflow-visible"
        >
          <defs>
            <marker
              id="arrow"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--muted-foreground)" />
            </marker>
            <marker
              id="arrow-hot"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--destructive)" />
            </marker>
          </defs>
          {edges.map((edge) => {
            const id = `${edge.parent.id}>${edge.child.id}`
            const hot = editable && hoveredEdge === id
            return (
              <g key={id}>
                <path
                  d={curve(edge.from, edge.to)}
                  fill="none"
                  stroke={hot ? "var(--destructive)" : "var(--muted-foreground)"}
                  strokeOpacity={hot ? 1 : 0.55}
                  strokeWidth={hot ? 2 : 1.5}
                  markerEnd={hot ? "url(#arrow-hot)" : "url(#arrow)"}
                />
                {editable && (
                  // A wide, invisible stroke so the arrow is easy to hover and click.
                  // biome-ignore lint/a11y/noStaticElementInteractions: the "Can contain" menus are the keyboard way to do this
                  <path
                    d={curve(edge.from, edge.to)}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    className="pointer-events-auto cursor-pointer"
                    onPointerEnter={() => setHoveredEdge(id)}
                    onPointerLeave={() => setHoveredEdge(null)}
                    onClick={() => toggle(edge.parent, edge.child, false)}
                  >
                    <title>{`Click to stop ${edge.parent.name} containing ${edge.child.name}`}</title>
                  </path>
                )}
              </g>
            )
          })}
          {drag && (
            <path
              d={curve(drag.from, drag.to)}
              fill="none"
              stroke="var(--primary)"
              strokeWidth={2}
              strokeDasharray="5 4"
              markerEnd="url(#arrow)"
            />
          )}
        </svg>

        {/* Lets clicks through to the arrows underneath; the nodes take their own. */}
        <div className="pointer-events-none relative flex min-w-[560px] flex-col gap-16">
          {levels.map((level) => (
            <div key={level} className="flex items-center gap-4">
              <span className="w-28 shrink-0 text-xs font-medium text-muted-foreground">
                {levelNames[level]}
              </span>
              <div className="flex flex-1 flex-wrap justify-center gap-x-6 gap-y-4">
                {all
                  .filter((t) => t.level === level)
                  .map((type) => (
                    <TypeNode
                      key={type.id}
                      type={type}
                      candidates={all.filter((t) => t.level === childLevel[type.level])}
                      editable={editable}
                      dropTarget={drag !== null && type.level === childLevel[drag.parent.level]}
                      nodeRef={(el) => {
                        if (el) nodes.current.set(type.id, el)
                        else nodes.current.delete(type.id)
                      }}
                      onStartDrag={(event) => startDrag(type, event)}
                      onToggle={(child, allowed) => toggle(type, child, allowed)}
                    />
                  ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {(unusable.length > 0 || loose.length > 0) && (
        <ul className="space-y-1.5">
          {unusable.map((t) => (
            <li key={t.id} className="flex items-center gap-2 text-amber-400">
              <TriangleAlertIcon className="size-3.75" />
              No type can contain {t.name}, so it can't be used. Draw an arrow to it.
            </li>
          ))}
          {loose.map((t) => (
            <li key={t.id} className="flex items-center gap-2 text-muted-foreground">
              <TriangleAlertIcon className="size-3.75" />
              {t.name} can't be put in an epic. Tasks of this type stand on their own.
            </li>
          ))}
        </ul>
      )}
      <FieldError>{setChildren.isError && errorMessage(setChildren.error)}</FieldError>
    </section>
  )
}

function TypeNode({
  type,
  candidates,
  editable,
  dropTarget,
  nodeRef,
  onStartDrag,
  onToggle
}: {
  readonly type: TaskType
  readonly candidates: ReadonlyArray<TaskType>
  readonly editable: boolean
  readonly dropTarget: boolean
  readonly nodeRef: (el: HTMLElement | null) => void
  readonly onStartDrag: (event: ReactPointerEvent) => void
  readonly onToggle: (child: TaskType, allowed: boolean) => void
}) {
  const { fg } = colorStyles[type.color]
  return (
    <div
      ref={nodeRef}
      data-type-id={type.id}
      className={`pointer-events-auto relative flex min-w-28 flex-col items-center rounded-lg border bg-card px-3 py-2 ${type.hidden ? "opacity-50" : ""} ${dropTarget ? "border-primary shadow-[0_0_0_3px] shadow-primary/25" : ""}`}
      style={{ borderTopColor: dropTarget ? undefined : fg, borderTopWidth: 2 }}
    >
      <span className="flex items-center gap-1.5 font-medium">
        <TaskTypeIcon type={type} />
        {type.name}
      </span>
      {type.hidden && <span className="text-xs text-muted-foreground">Hidden</span>}
      {candidates.length > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              className="mt-0.5 h-5 text-xs text-muted-foreground"
              aria-label={`What ${type.name} can contain`}
            >
              Contains {type.childTypeIds.length}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-56 p-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">
              {type.name} can contain
            </p>
            <div className="space-y-1.5">
              {candidates.map((child) => {
                const id = `contain-${type.id}-${child.id}`
                return (
                  <div key={child.id} className="flex items-center gap-2">
                    <Checkbox
                      id={id}
                      checked={type.childTypeIds.includes(child.id)}
                      disabled={!editable}
                      onCheckedChange={(checked) => onToggle(child, checked === true)}
                    />
                    <label htmlFor={id} className="flex items-center gap-1.5">
                      <TaskTypeIcon type={child} />
                      {child.name}
                    </label>
                  </div>
                )
              })}
            </div>
          </PopoverContent>
        </Popover>
      )}
      {editable && candidates.length > 0 && (
        // Drag handle; the "Contains" menu is the keyboard equivalent.
        <span
          title={`Drag to a type ${type.name} can contain`}
          onPointerDown={onStartDrag}
          className="absolute -bottom-[7px] left-1/2 size-3 -translate-x-1/2 cursor-grab rounded-full border-2 border-card bg-muted-foreground hover:bg-primary"
        />
      )}
    </div>
  )
}
