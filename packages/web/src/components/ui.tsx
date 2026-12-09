import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react"

const buttonStyles = {
  primary: "bg-neutral-900 text-white hover:bg-neutral-700",
  secondary: "border border-neutral-300 bg-white hover:bg-neutral-100",
  danger: "bg-red-600 text-white hover:bg-red-700",
  ghost: "text-neutral-600 hover:bg-neutral-100"
} as const

export function Button({
  variant = "primary",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { readonly variant?: keyof typeof buttonStyles }) {
  return (
    <button
      type={type}
      className={`rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${buttonStyles[variant]} ${className}`}
      {...props}
    />
  )
}

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm focus:border-neutral-500 focus:outline-none ${className}`}
      {...props}
    />
  )
}

export function Field({
  label,
  hint,
  children
}: {
  readonly label: string
  readonly hint?: ReactNode
  readonly children: ReactNode
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed as children
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      <div className="mt-1">{children}</div>
      {hint && <span className="mt-1 block text-xs text-neutral-500">{hint}</span>}
    </label>
  )
}

export function ErrorText({ children }: { readonly children: ReactNode }) {
  return children ? <p className="text-sm text-red-600">{children}</p> : null
}

export function Card({
  children,
  className = ""
}: {
  readonly children: ReactNode
  readonly className?: string
}) {
  return (
    <section className={`rounded-lg border border-neutral-200 bg-white p-5 ${className}`}>
      {children}
    </section>
  )
}
