import type { ScreeningResult } from "../domain/transaction";

export class ScreeningService {
  private readonly terms: string[];

  constructor(highRiskTerms: string[]) {
    this.terms = highRiskTerms.map((t) => t.toLowerCase()).filter(Boolean);
  }

  screen(input: { purpose?: unknown }): ScreeningResult {
    const purpose = typeof input.purpose === "string" ? input.purpose.toLowerCase() : "";
    if (purpose.trim() === "") return { verdict: "ACCEPT" };
    const hit = this.terms.find((term) => purpose.includes(term));
    if (hit) {
      return { verdict: "BLACKLIST", reason: `purpose contains high-risk term "${hit}"` };
    }
    return { verdict: "ACCEPT" };
  }
}
