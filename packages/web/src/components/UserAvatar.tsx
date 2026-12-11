import { Avatar, AvatarFallback, AvatarImage } from "@tasuki/ui/components/avatar"

/** A user's picture, or their initials when they have none. */
export function UserAvatar({
  name,
  image,
  className
}: {
  readonly name: string
  readonly image: string | null
  readonly className?: string
}) {
  return (
    <Avatar className={className}>
      {image && <AvatarImage src={image} alt="" />}
      <AvatarFallback className="text-xs">{initials(name)}</AvatarFallback>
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
