import type { ReactNode } from "react"

/** The top of a page inside the org shell: a title, optional actions, and optional tabs below. */
export function PageHeader({
  title,
  actions,
  tabs
}: {
  readonly title: ReactNode
  readonly actions?: ReactNode
  readonly tabs?: ReactNode
}) {
  return (
    <header className={`border-b px-7 pt-[18px] ${tabs ? "" : "pb-4"}`}>
      <div className="flex min-h-7.5 flex-wrap items-center gap-3">
        <h1 className="mr-auto text-lg font-semibold">{title}</h1>
        {actions}
      </div>
      {tabs && (
        <nav aria-label="Sections" className="mt-2 flex flex-wrap gap-x-6">
          {tabs}
        </nav>
      )}
    </header>
  )
}

/** Classes for a tab link in `PageHeader`; the active one is underlined in the primary color. */
export const tabClass =
  "flex h-[42px] items-center px-0.5 font-medium text-muted-foreground shadow-[inset_0_-2px_0_transparent] hover:text-foreground"
export const activeTabClass = "text-foreground shadow-[inset_0_-2px_0_var(--primary)]"
