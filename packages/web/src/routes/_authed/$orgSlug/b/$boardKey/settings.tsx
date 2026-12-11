import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import type { UserId } from "@tasuki/domain/Auth"
import type { Board, BoardVisibility } from "@tasuki/domain/Boards"
import type { RoleId } from "@tasuki/domain/Ids"
import type { MyOrg } from "@tasuki/domain/Orgs"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger
} from "@tasuki/ui/components/alert-dialog"
import { Button } from "@tasuki/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from "@tasuki/ui/components/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel
} from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@tasuki/ui/components/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@tasuki/ui/components/table"
import { Textarea } from "@tasuki/ui/components/textarea"
import { ChevronLeftIcon, XIcon } from "lucide-react"
import { type FormEvent, useState } from "react"
import { ColumnsTab } from "../../../../../components/board-settings/ColumnsTab.tsx"
import { LabelsTab } from "../../../../../components/board-settings/LabelsTab.tsx"
import { TypesTab } from "../../../../../components/board-settings/TypesTab.tsx"
import { Can } from "../../../../../components/Can.tsx"
import { activeTabClass, PageHeader, tabClass } from "../../../../../components/PageHeader.tsx"
import { UserAvatar } from "../../../../../components/UserAvatar.tsx"
import { VisibilityField } from "../../../../../components/VisibilityField.tsx"
import { callApi } from "../../../../../lib/api.ts"
import { meQuery } from "../../../../../lib/auth.ts"
import { boardMembersQuery, boardRolesQuery, boardsKey } from "../../../../../lib/boards.ts"
import { errorMessage } from "../../../../../lib/errors.ts"
import { membersQuery } from "../../../../../lib/orgs.ts"
import { useOrg } from "../../../$orgSlug.tsx"
import { useBoard } from "../$boardKey.tsx"

type Tab = "general" | "members" | "columns" | "types" | "labels"

export const Route = createFileRoute("/_authed/$orgSlug/b/$boardKey/settings")({
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } =>
    search.tab === "members" ||
    search.tab === "columns" ||
    search.tab === "types" ||
    search.tab === "labels"
      ? { tab: search.tab }
      : {},
  component: BoardSettings
})

function BoardSettings() {
  const org = useOrg()
  const board = useBoard()
  const { tab = "general" } = Route.useSearch()
  const tabLink = (to: Tab, label: string) => (
    <Link
      to="/$orgSlug/b/$boardKey/settings"
      params={{ orgSlug: org.slug, boardKey: board.key }}
      search={to === "general" ? {} : { tab: to }}
      className={`${tabClass} ${tab === to ? activeTabClass : ""}`}
      aria-current={tab === to ? "page" : undefined}
    >
      {label}
    </Link>
  )

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-1">
            <Link
              to="/$orgSlug/b/$boardKey"
              params={{ orgSlug: org.slug, boardKey: board.key }}
              aria-label={`Back to ${board.name}`}
              className="-ml-1.5 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ChevronLeftIcon className="size-4" />
            </Link>
            {board.name} settings
          </span>
        }
        tabs={
          <>
            {tabLink("general", "General")}
            {tabLink("members", "Members")}
            {tabLink("columns", "Columns")}
            {tabLink("types", "Types")}
            {tabLink("labels", "Labels")}
          </>
        }
      />
      <div className="flex-1 overflow-auto">
        {tab === "general" && <GeneralTab key={board.id} org={org} board={board} />}
        {tab === "members" && <MembersTab org={org} board={board} />}
        {tab === "columns" && <ColumnsTab board={board} />}
        {tab === "types" && <TypesTab board={board} />}
        {tab === "labels" && <LabelsTab board={board} />}
      </div>
    </>
  )
}

function GeneralTab({ org, board }: { readonly org: MyOrg; readonly board: Board }) {
  const queryClient = useQueryClient()
  const editable = board.permissions.includes("board:update")
  const [name, setName] = useState(board.name)
  const [description, setDescription] = useState(board.description)
  const [visibility, setVisibility] = useState<BoardVisibility>(board.visibility)
  const [defaultRoleId, setDefaultRoleId] = useState<RoleId>(board.defaultRole.id)
  const dirty =
    name.trim() !== board.name ||
    description.trim() !== board.description ||
    visibility !== board.visibility ||
    defaultRoleId !== board.defaultRole.id

  const refresh = () => queryClient.invalidateQueries({ queryKey: boardsKey(org.id) })

  const update = useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.boards.update({
          params: { boardId: board.id },
          payload: {
            name: name.trim(),
            description: description.trim(),
            visibility,
            defaultRoleId
          }
        })
      ),
    onSuccess: refresh
  })

  const setArchived = useMutation({
    mutationFn: (archive: boolean) =>
      callApi((client) =>
        archive
          ? client.boards.archive({ params: { boardId: board.id } })
          : client.boards.restore({ params: { boardId: board.id } })
      ),
    onSuccess: refresh
  })

  const save = (event: FormEvent) => {
    event.preventDefault()
    update.mutate()
  }

  return (
    <div className="max-w-xl space-y-6 px-7 py-6">
      <Card>
        <CardContent>
          <form onSubmit={save}>
            <FieldGroup>
              <div className="flex gap-3">
                <Field className="flex-1">
                  <FieldLabel htmlFor="board-name">Name</FieldLabel>
                  <Input
                    id="board-name"
                    required
                    maxLength={80}
                    value={name}
                    disabled={!editable}
                    onChange={(e) => setName(e.target.value)}
                  />
                </Field>
                <Field className="w-28">
                  <FieldLabel htmlFor="board-key">Key</FieldLabel>
                  <Input id="board-key" value={board.key} disabled className="tabular-nums" />
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="board-description">Description</FieldLabel>
                <Textarea
                  id="board-description"
                  maxLength={2000}
                  value={description}
                  disabled={!editable}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </Field>
              <VisibilityField
                orgId={org.id}
                orgName={org.name}
                visibility={visibility}
                defaultRoleId={defaultRoleId}
                disabled={!editable}
                onVisibilityChange={setVisibility}
                onDefaultRoleChange={setDefaultRoleId}
              />
              <FieldError>{update.isError && errorMessage(update.error)}</FieldError>
              {update.isSuccess && !dirty && <p className="text-muted-foreground">Saved.</p>}
              {editable ? (
                <Button
                  type="submit"
                  className="self-start"
                  disabled={!dirty || name.trim() === ""}
                  loading={update.isPending}
                >
                  {update.isPending ? "Saving…" : "Save"}
                </Button>
              ) : (
                <FieldDescription>
                  {board.archivedAt !== null
                    ? "Restore the board to change its settings."
                    : "Only Board Admins can change these settings."}
                </FieldDescription>
              )}
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

      <Can perm="board:archive" board={board}>
        <Card>
          <CardHeader>
            <CardTitle>{board.archivedAt === null ? "Archive board" : "Restore board"}</CardTitle>
            <CardDescription>
              {board.archivedAt === null
                ? "Archived boards are hidden from the sidebar and read-only. You can restore it later, and its key stays reserved."
                : "Brings the board back to the sidebar and makes it editable again."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {board.archivedAt === null ? (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline">Archive board</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Archive “{board.name}”?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Nobody can change it until it's restored.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <Button
                      onClick={() => setArchived.mutate(true)}
                      loading={setArchived.isPending}
                    >
                      {setArchived.isPending ? "Archiving…" : "Archive board"}
                    </Button>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : (
              <Button
                variant="outline"
                loading={setArchived.isPending}
                onClick={() => setArchived.mutate(false)}
              >
                {setArchived.isPending ? "Restoring…" : "Restore board"}
              </Button>
            )}
            <FieldError>{setArchived.isError && errorMessage(setArchived.error)}</FieldError>
          </CardContent>
        </Card>
      </Can>
    </div>
  )
}

function MembersTab({ org, board }: { readonly org: MyOrg; readonly board: Board }) {
  const queryClient = useQueryClient()
  const { data: me } = useSuspenseQuery(meQuery)
  const manage = board.permissions.includes("board:manage_members")
  const members = useQuery(boardMembersQuery(board.id))
  const roles = useQuery({ ...boardRolesQuery(org.id), enabled: manage })
  const orgMembers = useQuery({ ...membersQuery(org.id), enabled: manage })

  const [userId, setUserId] = useState<UserId | "">("")
  const [roleId, setRoleId] = useState<RoleId>(SystemRoleIds.editor)

  const refresh = async (changedUser: UserId) => {
    await queryClient.invalidateQueries({ queryKey: boardMembersQuery(board.id).queryKey })
    // Changing your own board role changes what you can do here.
    if (changedUser === me?.id) await queryClient.invalidateQueries({ queryKey: boardsKey(org.id) })
  }

  const add = useMutation({
    mutationFn: (input: { userId: UserId; roleId: RoleId }) =>
      callApi((client) =>
        client.boardMembers.add({ params: { boardId: board.id }, payload: input })
      ),
    onSuccess: async (_, input) => {
      setUserId("")
      await refresh(input.userId)
    }
  })
  const changeRole = useMutation({
    mutationFn: (input: { userId: UserId; roleId: RoleId }) =>
      callApi((client) =>
        client.boardMembers.changeRole({
          params: { boardId: board.id, userId: input.userId },
          payload: { roleId: input.roleId }
        })
      ),
    onSuccess: (_, input) => refresh(input.userId)
  })
  const remove = useMutation({
    mutationFn: (userId: UserId) =>
      callApi((client) => client.boardMembers.remove({ params: { boardId: board.id, userId } })),
    onSuccess: (_, userId) => refresh(userId)
  })

  const onBoard = new Set(members.data?.map((m) => m.user.id))
  const addable = (orgMembers.data ?? []).filter((m) => !onBoard.has(m.user.id))
  const error = add.error ?? changeRole.error ?? remove.error

  return (
    <div className="max-w-3xl space-y-6 px-7 py-6">
      <p className="text-muted-foreground">
        {board.visibility === "org"
          ? `Everyone in ${org.name} can see this board as ${board.defaultRole.name}. Members below get their own role instead.`
          : `Only the people below can see this board.`}{" "}
        Organization owners and admins can always see every board.
      </p>

      {manage && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (userId) add.mutate({ userId, roleId })
          }}
        >
          <Field className="min-w-56 flex-1">
            <FieldLabel htmlFor="add-member">Add someone from {org.name}</FieldLabel>
            <Select value={userId} onValueChange={(value) => setUserId(value as UserId)}>
              <SelectTrigger id="add-member" className="w-full">
                <SelectValue
                  placeholder={addable.length ? "Choose a person" : "Everyone is on this board"}
                />
              </SelectTrigger>
              <SelectContent>
                {addable.map((m) => (
                  <SelectItem key={m.user.id} value={m.user.id}>
                    {m.user.name}
                    <span className="text-muted-foreground">{m.user.email}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="w-40">
            <FieldLabel htmlFor="add-member-role">Role</FieldLabel>
            <Select value={roleId} onValueChange={(value) => setRoleId(value as RoleId)}>
              <SelectTrigger id="add-member-role" className="w-full">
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
          <Button type="submit" disabled={!userId} loading={add.isPending}>
            {add.isPending ? "Adding…" : "Add"}
          </Button>
        </form>
      )}

      <Card className="gap-0 py-0">
        {members.isPending && <p className="p-5 text-muted-foreground">Loading…</p>}
        {members.isError && <FieldError className="p-5">{errorMessage(members.error)}</FieldError>}
        {members.data && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Person</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="pr-5">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.data.map((member) => (
                <TableRow key={member.user.id}>
                  <TableCell className="pl-5">
                    <div className="flex items-center gap-2">
                      <UserAvatar
                        name={member.user.name}
                        image={member.user.image}
                        className="size-6"
                      />
                      <span className="font-medium">{member.user.name}</span>
                      {member.user.id === me?.id && (
                        <span className="text-muted-foreground">(you)</span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    {manage && roles.data ? (
                      <Select
                        value={member.role.id}
                        disabled={changeRole.isPending}
                        onValueChange={(value) =>
                          changeRole.mutate({ userId: member.user.id, roleId: value as RoleId })
                        }
                      >
                        <SelectTrigger size="sm" aria-label={`Role for ${member.user.name}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {roles.data.map((role) => (
                            <SelectItem key={role.id} value={role.id}>
                              {role.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="text-muted-foreground">{member.role.name}</span>
                    )}
                  </TableCell>
                  <TableCell className="pr-5 text-right">
                    {manage && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${member.user.name} from the board`}
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(member.user.id)}
                      >
                        <XIcon />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      <FieldError>{error && errorMessage(error)}</FieldError>
    </div>
  )
}
