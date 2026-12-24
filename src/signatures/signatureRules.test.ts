import { describe, expect, it } from "vitest"
import { mergeBoard, submissionId } from "./carvedLines"
import {
  characterCount,
  clipCharacters,
  signatureProblem,
  tidyInitials,
  tidySignatureText,
} from "./signatureRules"

describe("carved line rules", () => {
  it("counts what a reader sees, so Korean and English share one limit", () => {
    expect(characterCount("nailed it!")).toBe(10)
    expect(characterCount("드디어 표까지 했다!")).toBe(11)
    expect(characterCount("🎉🎉")).toBe(2)
    expect(clipCharacters("가나다라", 3)).toBe("가나다")
  })

  it("tidies spacing and invisible characters, and upper-cases initials", () => {
    expect(tidySignatureText("  nailed​   it! ")).toBe("nailed it!")
    const family = "👨\u200d👩\u200d👧\u200d👦"
    expect(tidySignatureText(family.repeat(6))).toBe(family.repeat(6))
    expect(characterCount(tidySignatureText(family.repeat(6)))).toBe(6)
    expect(tidyInitials(" j w ")).toBe("JW")
  })

  it("refuses links, contact details and lengths past the arcade limits", () => {
    expect(signatureProblem("JW", "nailed it!")).toBeNull()
    expect(signatureProblem("", "ㅋㅋㅋ")).toBeNull()
    expect(signatureProblem("ABCD", "hi")).toBe("initials")
    expect(signatureProblem("J.W", "hi")).toBe("initials")
    expect(signatureProblem("", "")).toBe("message")
    expect(signatureProblem("", "가".repeat(21))).toBe("message")
    for (const line of ["see nabi.com", "www.x", "https://a", "me@mail.kr", "@handle", "010-1234-5678"]) {
      expect(signatureProblem("", line)).toBe("contact")
    }
  })

  it.each([
    "@나비선생", "＠ｎａ", "＠나비", "@山田", "@علي", "@나_",
    "@나\u200C비", "나＠집", "나비.com", "나비．ｋｒ", "ｗｗｗ．나비",
    "０１０１２３４５６７", "０1２3４5６", "٠١٢٣٤٥٦", "१२३४५६७",
    "1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣", "123\u200D45\u200C67", "12\u030134567",
    "123 (45) 67", "(02) 123-4567", "010 - 1234 - 5678", "010/1234/5678", "010 / 1234 / 5678", "010. 1234. 5678",
    "@k-pop", "nabi.blog", "nabi_＠mail.fr", "나비.한국",
    "youtu.be/AbCdEf", "인스타 @j.smith", "nabi。com", "example.ai", "123·4567", "123・4567", "2026.12.25",
    ...[..."‐‑–—−ー"].map((dash) => `123${dash}4567`),
  ])("refuses contact details in %s", (line) => {
    expect(signatureProblem("", line)).toBe("contact")
  })

  it.each([
    "3번 만에 성공", "2026년 첫 글", "2026년 12월 25일", "100% 이해!!!!!!!!!!",
    "1, 2, 3 다 했다", "5장 연속 3일째", "10분 20초 걸림", "@_@ 어렵다", "@ㅅ@",
    "ㅋㅋㅋㅋㅋㅋㅋㅋ", "드디어...끝.", "# 제목 끝!", "👨‍👩‍👧 같이 했다", "1️⃣2️⃣3️⃣ 완료",
    "가.나.다", "v2.0 도전", "nailed it on try 3", "24/7 markdown", "level 1 → 2",
    "2026. 12. 25. 완주", "Done 12. 25. 2026", "①②③④⑤⑥⑦ 다 풀었다", "1. 2. 3. 4. 5. 6. 7",
    "@ㅇㅅㅇ@ 신기해", "@_ㅅ_@", "２０２６．１２．２５ 성공", "0점에서 100점 1000번", "끝.GG!", "해냈다.한국어로도!", "＠_＠; 어렵다", "@나", "2026/12/25 완주", "100/100 100점", "5/5 다섯 번째", "１２３-４５６", "1234번 5678",
  ])("allows everyday text in %s", (line) => {
    expect(signatureProblem("", line)).toBeNull()
  })

  it("puts my own unapproved lines on my board, newest first, once each", () => {
    const approved = [
      { id: "a", initials: "AA", message: "old", createdAt: 1 },
      { id: "b", initials: "BB", message: "mine, approved", createdAt: 3 },
    ]
    const own = [
      { id: "b", initials: "BB", message: "mine, approved", createdAt: 3 },
      { id: "c", initials: "", message: "mine, waiting", createdAt: 2 },
    ]
    expect(mergeBoard(approved, own).map(({ id, mine }) => [id, mine])).toEqual([
      ["b", true],
      ["c", true],
      ["a", false],
    ])
  })

  it("keeps the submission id when the same line is sent again", () => {
    let next = 0
    const newId = () => `id-${(next += 1)}`
    const first = submissionId(null, "JW|nailed it!", newId)
    expect(submissionId(first, "JW|nailed it!", newId).id).toBe(first.id)
    expect(submissionId(first, "JW|nailed it!!", newId).id).not.toBe(first.id)
  })
})
