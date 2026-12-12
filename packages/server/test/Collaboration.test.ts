import { assert, describe, it, layer } from "@effect/vitest"
import { UserId } from "@tasuki/domain/Auth"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import type { RichText } from "@tasuki/domain/Tasks"
import { Effect, Exit, Ref } from "effect"
import { SqlClient } from "effect/sql"
import { Attachments } from "../src/services/Attachments.ts"
import { extractMentionIds, isCommentEmpty } from "../src/services/Comments.ts"
import { contentDisposition, presignS3Url, TestObjectStore } from "../src/services/ObjectStorage.ts"
import { addMember, createUser, ownerWithOrg, signInAs, TestApp } from "./support/TestApp.ts"

const textDoc = (text: string): RichText => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }]
})

const mentionDoc = (text: string, userIds: ReadonlyArray<string>): RichText => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        ...userIds.flatMap((id) => [
          { type: "mention", attrs: { id, label: "Someone" } },
          { type: "text", text: " " }
        ]),
        { type: "text", text }
      ]
    }
  ]
})

describe("Comments helpers", () => {
  it("extracts unique UUID mention ids and ignores invalid values", () => {
    const u1 = "01900000-0000-7000-8000-000000000001"
    const u2 = "01900000-0000-7000-8000-000000000002"
    const doc = mentionDoc("please check", [u1, u2, u1, "not-a-uuid"])
    assert.deepStrictEqual(extractMentionIds(doc), [UserId.make(u1), UserId.make(u2)])
  })

  it("detects empty comments vs text or mention-only comments", () => {
    assert.isTrue(isCommentEmpty({ type: "doc", content: [{ type: "paragraph" }] }))
    assert.isTrue(isCommentEmpty(textDoc("   ")))
    assert.isFalse(isCommentEmpty(textDoc("Looks good")))
    assert.isFalse(
      isCommentEmpty({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "mention", attrs: { id: "01900000-0000-7000-8000-000000000001" } }]
          }
        ]
      })
    )
  })
})

describe("ObjectStorage SigV4", () => {
  it("produces deterministic presigned S3 URLs with query params", () => {
    const fixed = new Date("2026-12-12T00:00:00.000Z")
    const signed = presignS3Url(
      {
        endpoint: "http://localhost:8333",
        bucket: "tasuki-attachments",
        accessKeyId: "tasuki",
        secretAccessKey: "tasukisecret",
        region: "auto",
        forcePathStyle: true
      },
      {
        method: "GET",
        key: "orgs/1/file name.png",
        expiresInSeconds: 300,
        query: { "response-content-disposition": contentDisposition("file name.png") },
        now: fixed
      }
    )
    assert.include(signed.url, "http://localhost:8333/tasuki-attachments/orgs/1/file%20name.png?")
    assert.include(signed.url, "X-Amz-Algorithm=AWS4-HMAC-SHA256")
    assert.include(signed.url, "X-Amz-Date=20261212T000000Z")
    assert.include(signed.url, "X-Amz-Expires=300")
    assert.include(signed.url, "response-content-disposition=")
    assert.match(signed.url, /X-Amz-Signature=[0-9a-f]{64}$/)
    assert.strictEqual(signed.expiresAt.getTime(), fixed.getTime() + 300_000)
  })
})

layer(TestApp, { timeout: "30 seconds" })("Collaboration (Phase 5)", (it) => {
  it.effect("comments, @mentions, watchers and notifications work end-to-end", () =>
    Effect.gen(function* () {
      const { client, owner, org } = yield* ownerWithOrg
      const editor = yield* addMember(org.id)
      yield* signInAs(owner)
      const outsider = yield* addMember(org.id)
      yield* signInAs(owner)
      const viewer = yield* addMember(org.id)
      yield* signInAs(owner)

      // Private board: owner + editor + viewer can see it; outsider cannot.
      const board = yield* client.boards.create({
        params: { orgId: org.id },
        payload: { name: "Secret", key: "SEC", visibility: "private" }
      })
      yield* client.boardMembers.add({
        params: { boardId: board.id },
        payload: { userId: editor.id, roleId: SystemRoleIds.editor }
      })
      yield* client.boardMembers.add({
        params: { boardId: board.id },
        payload: { userId: viewer.id, roleId: SystemRoleIds.viewer }
      })

      // Editor received "invited" (from addMember) and "board_added" (most recent).
      yield* signInAs(editor)
      const editorNotifsAfterAdd = yield* client.notifications.list({ query: {} })
      assert.deepStrictEqual(
        editorNotifsAfterAdd.map((n) => n.kind),
        ["board_added", "invited"]
      )
      yield* client.notifications.markAllRead()

      // Owner creates a task assigned to editor -> editor gets assigned notification and watches it.
      yield* signInAs(owner)
      const task = yield* client.tasks.create({
        params: { boardId: board.id },
        payload: { title: "Ship collaboration", assigneeId: editor.id }
      })
      assert.isTrue(task.watching)
      assert.strictEqual(task.watcherCount, 2) // owner (reporter) + editor (assignee)

      yield* signInAs(editor)
      const unreadAssigned = yield* client.notifications.unreadCount()
      assert.strictEqual(unreadAssigned.count, 1)
      const assignedList = yield* client.notifications.list({ query: { unreadOnly: "true" } })
      const firstAssigned = assignedList[0]
      assert.isDefined(firstAssigned)
      assert.strictEqual(firstAssigned?.kind, "assigned")
      assert.strictEqual(firstAssigned?.payload.taskKey, task.key)
      if (firstAssigned) {
        yield* client.notifications.markRead({ params: { notificationId: firstAssigned.id } })
      }
      assert.strictEqual((yield* client.notifications.unreadCount()).count, 0)

      // Viewer cannot comment (403 Forbidden).
      yield* signInAs(viewer)
      const viewerComment = yield* Effect.exit(
        client.comments.create({
          params: { taskId: task.id },
          payload: { body: textDoc("Can I comment?") }
        })
      )
      assert.isTrue(Exit.isFailure(viewerComment))

      // Owner comments mentioning both editor (visible) and outsider (hidden on private board).
      yield* signInAs(owner)
      const created = yield* client.comments.create({
        params: { taskId: task.id },
        payload: { body: mentionDoc("please review", [editor.id, outsider.id]) }
      })
      // Outsider is stripped from mentions and never notified.
      assert.deepStrictEqual(created.mentions, [editor.id])
      assert.isTrue(created.canEdit)
      assert.isTrue(created.canDelete)

      yield* signInAs(outsider)
      const outsiderNotifs = yield* client.notifications.list({ query: {} })
      assert.isFalse(outsiderNotifs.some((n) => n.kind === "mention" || n.kind === "comment"))

      // Editor gets exactly ONE "mention" notification (not a duplicate "comment" one).
      yield* signInAs(editor)
      const editorUnread = yield* client.notifications.list({ query: { unreadOnly: "true" } })
      assert.strictEqual(editorUnread.length, 1)
      assert.strictEqual(editorUnread[0]?.kind, "mention")

      // Editor cannot edit or delete owner's comment.
      const editAttempt = yield* Effect.exit(
        client.comments.update({
          params: { commentId: created.id },
          payload: { body: textDoc("hijack") }
        })
      )
      assert.isTrue(Exit.isFailure(editAttempt))
      const deleteAttempt = yield* Effect.exit(
        client.comments.delete({ params: { commentId: created.id } })
      )
      assert.isTrue(Exit.isFailure(deleteAttempt))

      // Owner can edit their comment.
      yield* signInAs(owner)
      const edited = yield* client.comments.update({
        params: { commentId: created.id },
        payload: { body: textDoc("updated comment") }
      })
      assert.isNotNull(edited.editedAt)

      // Editor replies -> owner (watcher) gets a "comment" notification.
      yield* signInAs(editor)
      const reply = yield* client.comments.create({
        params: { taskId: task.id },
        payload: { body: textDoc("Looks good!") }
      })
      yield* signInAs(owner)
      const ownerUnread = yield* client.notifications.list({ query: { unreadOnly: "true" } })
      assert.strictEqual(ownerUnread.length, 1)
      assert.strictEqual(ownerUnread[0]?.kind, "comment")

      // Owner can unwatch and watch the task.
      const unwatched = yield* client.tasks.unwatch({ params: { taskId: task.id } })
      assert.isFalse(unwatched.watching)
      assert.strictEqual(unwatched.watcherCount, 1)
      const rewatched = yield* client.tasks.watch({ params: { taskId: task.id } })
      assert.isTrue(rewatched.watching)
      assert.strictEqual(rewatched.watcherCount, 2)

      // Owner (Board Admin / Org Owner with comment:delete_any) can delete editor's reply.
      yield* client.comments.delete({ params: { commentId: reply.id } })
      const remaining = yield* client.comments.list({ params: { taskId: task.id } })
      assert.strictEqual(remaining.length, 1)
      assert.strictEqual(remaining[0]?.id, created.id)
    })
  )

  it.effect("attachments upload, confirm, download, delete and pending cleanup", () =>
    Effect.gen(function* () {
      const { client, owner, org } = yield* ownerWithOrg
      const editor = yield* addMember(org.id)
      yield* signInAs(owner)
      const viewer = yield* addMember(org.id)
      yield* signInAs(owner)

      const board = yield* client.boards.create({
        params: { orgId: org.id },
        payload: { name: "Files", key: "FIL", visibility: "private" }
      })
      yield* client.boardMembers.add({
        params: { boardId: board.id },
        payload: { userId: editor.id, roleId: SystemRoleIds.editor }
      })
      yield* client.boardMembers.add({
        params: { boardId: board.id },
        payload: { userId: viewer.id, roleId: SystemRoleIds.viewer }
      })

      const task = yield* client.tasks.create({
        params: { boardId: board.id },
        payload: { title: "Attach screenshot" }
      })

      // Viewer cannot request upload.
      yield* signInAs(viewer)
      const viewerUpload = yield* Effect.exit(
        client.attachments.requestUpload({
          params: { taskId: task.id },
          payload: { filename: "pic.png", contentType: "image/png", sizeBytes: 1024 }
        })
      )
      assert.isTrue(Exit.isFailure(viewerUpload))

      // Editor requests upload -> pending row is hidden from list until confirmed.
      yield* signInAs(editor)
      const upload = yield* client.attachments.requestUpload({
        params: { taskId: task.id },
        payload: { filename: "booking-flow.png", contentType: "image/png", sizeBytes: 312_000 }
      })
      assert.include(upload.uploadUrl, "https://storage.test/upload/")
      assert.strictEqual(
        (yield* client.attachments.list({ params: { taskId: task.id } })).length,
        0
      )

      // Confirming before the browser actually uploads to S3 fails.
      const prematureConfirm = yield* Effect.exit(
        client.attachments.confirm({ params: { attachmentId: upload.attachment.id } })
      )
      assert.isTrue(Exit.isFailure(prematureConfirm))

      // Simulate browser PUT to S3 by writing the object key into TestObjectStore.
      const sql = yield* SqlClient.SqlClient
      const [row] = yield* sql<{ objectKey: string }>`
        SELECT object_key FROM attachments WHERE id = ${upload.attachment.id}
      `.pipe(Effect.orDie)
      assert.isDefined(row)
      const objectKey = row?.objectKey ?? ""
      const store = yield* TestObjectStore
      yield* Ref.update(store, (map) => {
        const next = new Map(map)
        next.set(objectKey, { contentType: "image/png", sizeBytes: 312_000 })
        return next
      })

      // Confirm succeeds and attachment appears in list + downloadable by viewer.
      const confirmed = yield* client.attachments.confirm({
        params: { attachmentId: upload.attachment.id }
      })
      assert.strictEqual(confirmed.filename, "booking-flow.png")
      assert.strictEqual(confirmed.sizeBytes, 312_000)

      yield* signInAs(viewer)
      const listed = yield* client.attachments.list({ params: { taskId: task.id } })
      assert.strictEqual(listed.length, 1)
      assert.isFalse(listed[0]?.canDelete)
      const dl = yield* client.attachments.download({
        params: { attachmentId: confirmed.id },
        query: {}
      })
      assert.include(dl.url, "booking-flow.png")

      // Viewer cannot delete; owner (attachment:delete_any) can delete and removes S3 object.
      const viewerDelete = yield* Effect.exit(
        client.attachments.delete({ params: { attachmentId: confirmed.id } })
      )
      assert.isTrue(Exit.isFailure(viewerDelete))

      yield* signInAs(owner)
      yield* client.attachments.delete({ params: { attachmentId: confirmed.id } })
      assert.strictEqual(
        (yield* client.attachments.list({ params: { taskId: task.id } })).length,
        0
      )
      assert.isFalse((yield* Ref.get(store)).has(objectKey))

      // Pending cleanup deletes abandoned uploads older than 24h.
      const abandoned = yield* client.attachments.requestUpload({
        params: { taskId: task.id },
        payload: { filename: "stale.pdf", contentType: "application/pdf", sizeBytes: 5000 }
      })
      yield* sql`
        UPDATE attachments SET created_at = now() - interval '25 hours'
        WHERE id = ${abandoned.attachment.id}
      `.pipe(Effect.orDie)
      const attachmentsSvc = yield* Attachments
      const cleaned = yield* attachmentsSvc.cleanupPending(24)
      assert.strictEqual(cleaned, 1)
    })
  )

  it.effect("existing users receive an in-app notification when invited to an org", () =>
    Effect.gen(function* () {
      const { client, org } = yield* ownerWithOrg
      const invitee = yield* createUser("Invitee")
      yield* client.invitations.create({
        params: { orgId: org.id },
        payload: { email: invitee.email, roleId: SystemRoleIds.member }
      })
      yield* signInAs(invitee)
      const notifs = yield* client.notifications.list({ query: {} })
      assert.strictEqual(notifs.length, 1)
      assert.strictEqual(notifs[0]?.kind, "invited")
      assert.strictEqual(notifs[0]?.payload.orgName, org.name)
    })
  )
})
