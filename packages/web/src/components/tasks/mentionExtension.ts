import type { User } from "@tasuki/domain/Auth"
import type { RichText } from "@tasuki/domain/Tasks"
import { type Editor, mergeAttributes, Node } from "@tiptap/react"

/**
 * Inline `@mention` node for Tiptap comments. Serializes as
 * `{ type: "mention", attrs: { id, label } }`, matching the server extractor.
 */
export const MentionNode = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  selectable: false,
  atom: true,

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-id"),
        renderHTML: (attrs) => (attrs.id ? { "data-id": attrs.id } : {})
      },
      label: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-label"),
        renderHTML: (attrs) => (attrs.label ? { "data-label": attrs.label } : {})
      }
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-type="mention"]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const label = String(node.attrs.label ?? "user")
    return [
      "span",
      mergeAttributes({ "data-type": "mention", class: "mention" }, HTMLAttributes),
      `@${label}`
    ]
  },

  renderText({ node }) {
    return `@${String(node.attrs.label ?? "user")}`
  }
})

export interface MentionMatch {
  readonly query: string
  readonly from: number
  readonly to: number
}

/** Detects an active `@query` immediately before the cursor in the current text block. */
export const detectMentionQuery = (editor: Editor): MentionMatch | null => {
  const { selection } = editor.state
  if (!selection.empty) return null
  const { $from } = selection
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\ufffc", "\ufffc")
  const match = /(?:^|\s)@([^\s@\ufffc]{0,30})$/.exec(textBefore)
  if (!match) return null
  const query = match[1] ?? ""
  const to = selection.from
  const from = to - query.length - 1 // include `@`
  return { query, from, to }
}

/** Replaces the `@query` range with a mention node followed by a space. */
export const insertMention = (editor: Editor, range: { from: number; to: number }, user: User) => {
  editor
    .chain()
    .focus()
    .insertContentAt({ from: range.from, to: range.to }, [
      { type: "mention", attrs: { id: user.id, label: user.name } },
      { type: "text", text: " " }
    ])
    .run()
}

/** True when a comment document has neither non-whitespace text nor mention nodes. */
export const isCommentDocEmpty = (doc: RichText | null | undefined): boolean => {
  if (!doc) return true
  const hasContent = (node: unknown): boolean => {
    if (!node || typeof node !== "object") return false
    const record = node as Record<string, unknown>
    if (
      record.type === "text" &&
      typeof record.text === "string" &&
      record.text.trim().length > 0
    ) {
      return true
    }
    if (record.type === "mention" || record.type === "attachmentImage") return true
    if (Array.isArray(record.content)) return record.content.some(hasContent)
    return false
  }
  return !hasContent(doc)
}
