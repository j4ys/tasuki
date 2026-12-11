import { User, UserId } from "@tasuki/domain/Auth"
import { AttachmentId, NotificationId, OrgId } from "@tasuki/domain/Ids"
import { Notification } from "@tasuki/domain/Notifications"
import type { RichText } from "@tasuki/domain/Tasks"
import { describe, expect, it } from "vitest"
import {
  extractPastedImages,
  resolvePendingImagesInDoc
} from "../components/tasks/attachmentImageExtension.tsx"
import { isCommentDocEmpty } from "../components/tasks/mentionExtension.ts"
import { describeNotification, formatBytes, relativeTime } from "./collaboration.ts"

const id = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, "0")}`
const actor = new User({
  id: UserId.make(id(1)),
  email: "priya@example.com",
  name: "Priya",
  image: null
})

describe("formatBytes", () => {
  it("formats bytes, kilobytes and megabytes", () => {
    expect(formatBytes(512)).toBe("512 B")
    expect(formatBytes(312 * 1024)).toBe("312 KB")
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB")
  })
})

describe("relativeTime", () => {
  it("formats recent and older dates", () => {
    const now = new Date("2026-12-12T12:00:00Z")
    expect(relativeTime(new Date("2026-12-12T11:59:30Z"), now)).toBe("just now")
    expect(relativeTime(new Date("2026-12-12T11:45:00Z"), now)).toBe("15m ago")
    expect(relativeTime(new Date("2026-12-12T09:00:00Z"), now)).toBe("3h ago")
    expect(relativeTime(new Date("2026-12-10T12:00:00Z"), now)).toBe("2d ago")
  })
})

describe("describeNotification", () => {
  const base = {
    id: NotificationId.make(id(10)),
    orgId: OrgId.make(id(2)),
    entityType: "task",
    entityId: id(3),
    actor,
    readAt: null,
    createdAt: new Date()
  }

  it("describes mentions and links to the task", () => {
    const n = new Notification({
      ...base,
      kind: "mention",
      payload: { orgSlug: "acme", taskKey: "WEB-12", taskTitle: "Add vehicle" }
    })
    expect(describeNotification(n)).toEqual({
      text: "Priya mentioned you on WEB-12",
      detail: "Add vehicle",
      to: "/acme/t/WEB-12"
    })
  })

  it("describes board_added and links to the board", () => {
    const n = new Notification({
      ...base,
      kind: "board_added",
      entityType: "board",
      payload: { orgSlug: "acme", boardKey: "WEB", boardName: "Website", roleName: "Editor" }
    })
    expect(describeNotification(n)).toEqual({
      text: "Priya added you to Website",
      detail: "Role: Editor",
      to: "/acme/b/WEB"
    })
  })
})

describe("isCommentDocEmpty", () => {
  it("recognizes empty vs text vs mention-only documents", () => {
    expect(isCommentDocEmpty(null)).toBe(true)
    expect(isCommentDocEmpty({ type: "doc", content: [{ type: "paragraph" }] })).toBe(true)
    expect(
      isCommentDocEmpty({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "mention", attrs: { id: id(1) } }] }]
      })
    ).toBe(false)
    expect(
      isCommentDocEmpty({
        type: "doc",
        content: [{ type: "attachmentImage", attrs: { attachmentId: id(5), alt: "shot.png" } }]
      })
    ).toBe(false)
  })
})

describe("attachmentImage helpers", () => {
  it("extracts clipboard images and renames generic image.png files", () => {
    const generic = new File(["abc"], "image.png", { type: "image/png" })
    const named = new File(["def"], "diagram.webp", { type: "image/webp" })
    const text = new File(["ghi"], "notes.txt", { type: "text/plain" })
    const clipboard = {
      items: [
        { kind: "file", type: "image/png", getAsFile: () => generic },
        { kind: "file", type: "image/webp", getAsFile: () => named },
        { kind: "file", type: "text/plain", getAsFile: () => text }
      ],
      files: []
    } as unknown as DataTransfer

    const images = extractPastedImages(clipboard)
    expect(images).toHaveLength(2)
    expect(images[0]?.name).toMatch(/^pasted-image-\d{6}-\d+\.png$/)
    expect(images[1]?.name).toBe("diagram.webp")
  })

  it("resolves pending image nodes to uploaded attachmentIds and drops removed ones", () => {
    const attId = AttachmentId.make(id(99))
    const doc: RichText = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "See screenshot:" }] },
        {
          type: "attachmentImage",
          attrs: { pendingId: "p-1", previewUrl: "blob:http://localhost/1", alt: "shot.png" }
        },
        {
          type: "attachmentImage",
          attrs: { pendingId: "p-removed", previewUrl: "blob:http://localhost/2", alt: "old.png" }
        }
      ]
    }
    const resolved = resolvePendingImagesInDoc(
      doc,
      new Map([["p-1", { id: attId, filename: "shot.png" }]])
    )
    expect(resolved).toEqual({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "See screenshot:" }] },
        { type: "attachmentImage", attrs: { attachmentId: attId, alt: "shot.png" } }
      ]
    })
  })
})
