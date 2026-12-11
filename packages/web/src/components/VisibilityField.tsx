import { useQuery } from "@tanstack/react-query"
import type { BoardVisibility } from "@tasuki/domain/Boards"
import type { OrgId, RoleId } from "@tasuki/domain/Ids"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet
} from "@tasuki/ui/components/field"
import { RadioGroup, RadioGroupItem } from "@tasuki/ui/components/radio-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@tasuki/ui/components/select"
import { boardRolesQuery } from "../lib/boards.ts"

/** Who can see a board, and the role everyone in the org gets when it's org-visible. */
export function VisibilityField({
  orgId,
  orgName,
  visibility,
  defaultRoleId,
  disabled = false,
  onVisibilityChange,
  onDefaultRoleChange
}: {
  readonly orgId: OrgId
  readonly orgName: string
  readonly visibility: BoardVisibility
  readonly defaultRoleId: RoleId
  readonly disabled?: boolean
  readonly onVisibilityChange: (visibility: BoardVisibility) => void
  readonly onDefaultRoleChange: (roleId: RoleId) => void
}) {
  const roles = useQuery(boardRolesQuery(orgId))
  return (
    <FieldSet>
      <FieldLegend variant="label">Who can see it</FieldLegend>
      <RadioGroup
        value={visibility}
        disabled={disabled}
        onValueChange={(value) => onVisibilityChange(value as BoardVisibility)}
      >
        <Field orientation="horizontal">
          <RadioGroupItem value="private" id="visibility-private" />
          <FieldContent>
            <FieldLabel htmlFor="visibility-private">Board members</FieldLabel>
            <FieldDescription>
              People you add to the board. Organization owners and admins can always see it.
            </FieldDescription>
          </FieldContent>
        </Field>
        <Field orientation="horizontal">
          <RadioGroupItem value="org" id="visibility-org" />
          <FieldContent>
            <FieldLabel htmlFor="visibility-org">Everyone in {orgName}</FieldLabel>
            <FieldDescription>Members not on the board get the role below.</FieldDescription>
          </FieldContent>
        </Field>
      </RadioGroup>
      {visibility === "org" && (
        <Field className="max-w-60">
          <FieldLabel htmlFor="default-role">Role for everyone else</FieldLabel>
          <Select
            value={defaultRoleId}
            disabled={disabled}
            onValueChange={(value) => onDefaultRoleChange(value as RoleId)}
          >
            <SelectTrigger id="default-role" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(roles.data ?? []).map((role) => (
                <SelectItem key={role.id} value={role.id}>
                  {role.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
    </FieldSet>
  )
}
