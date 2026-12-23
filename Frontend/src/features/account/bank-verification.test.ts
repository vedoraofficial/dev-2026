import { describe, expect, it } from "vitest"

import { bankSchema } from "./schemas"

describe("bankSchema", () => {
  const valid = {
    accountHolderName: "Rohit Sharma",
    accountNumber: "123456789012",
    confirmAccountNumber: "123456789012",
    bankName: "HDFC Bank",
    ifscCode: "hdfc0001234",
    branch: "Shivajinagar",
    mobile: "9876543210",
    isPrimary: true,
  }
  const failingFields = (input: object) =>
    bankSchema.safeParse(input).error?.issues.map((i) => i.path[0])

  it("accepts complete details and upper-cases the IFSC", () => {
    expect(bankSchema.parse(valid).ifscCode).toBe("HDFC0001234")
  })

  it("rejects a mistyped account number", () => {
    expect(failingFields({ ...valid, confirmAccountNumber: "123456789013" })).toEqual([
      "confirmAccountNumber",
    ])
  })

  it("needs a branch and a valid mobile number", () => {
    expect(failingFields({ ...valid, branch: "", mobile: "12345" })).toEqual(["branch", "mobile"])
  })
})
