import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ScreeningService } from "../src/screening/screening-service";

const service = new ScreeningService(["potato", "eggs", "carrot", "broccoli", "asparagus"]);

describe("ScreeningService", () => {
  it("blacklists purposes containing a high-risk term, case-insensitive", () => {
    for (const purpose of ["potato", "Buying POTATOES", "fresh Eggs", "carrot cake", "BrOcCoLi", "asparagus soup"]) {
      const result = service.screen({ purpose });
      assert.equal(result.verdict, "BLACKLIST", purpose);
      assert.ok(result.reason);
    }
  });

  it("accepts clean, missing or empty purposes", () => {
    for (const purpose of ["Savings top-up", "", "   ", undefined, null, 123]) {
      assert.deepEqual(service.screen({ purpose }), { verdict: "ACCEPT" });
    }
  });
});
