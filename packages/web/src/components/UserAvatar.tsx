import { Avatar, AvatarFallback, AvatarImage } from "@tasuki/ui/components/avatar"

/** Initials backgrounds from the design; each person keeps the same one. */
const avatarColors = ["#7C4DDB", "#0B7A74", "#C0403F", "#2F66D0", "#5B7510", "#A35A00", "#9C2F7A"]

const colorFor = (name: string) => {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return avatarColors[hash % avatarColors.length]
}

/** A user's picture, or their initials on a color when they have none. */
export function UserAvatar({
  name,
  image,
  className = ""
}: {
  readonly name: string
  readonly image: string | null
  /** Size and text size, e.g. `size-5 text-[10px]`. */
  readonly className?: string
}) {
  return (
    // A text size from the caller must replace the default, not compete with it in the CSS.
    <Avatar className={/\btext-/.test(className) ? className : `text-xs ${className}`}>
      {image && <AvatarImage src={image} alt="" />}
      <AvatarFallback
        className="text-[length:inherit] font-semibold text-white"
        style={{ background: colorFor(name) }}
      >
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  )
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("")
