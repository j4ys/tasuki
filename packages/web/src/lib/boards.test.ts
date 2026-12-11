import { describe, expect, it } from "vitest"
import { suggestKey } from "./boards.ts"

describe("suggestKey", () => {
  it("uses initials for several words and three letters for one", () => {
    expect(suggestKey("Mobile app")).toBe("MA")
    expect(suggestKey("Website")).toBe("WEB")
    expect(suggestKey("Customer support desk")).toBe("CSD")
  })

  it("drops accents, punctuation and leading digits", () => {
    expect(suggestKey("Café ops")).toBe("CO")
    expect(suggestKey("2026 roadmap")).toBe("ROA")
    expect(suggestKey("Q1 — launch!")).toBe("QL")
  })

  it("returns nothing for a name without letters", () => {
    expect(suggestKey("  ")).toBe("")
    expect(suggestKey("2026")).toBe("")
  })
})
