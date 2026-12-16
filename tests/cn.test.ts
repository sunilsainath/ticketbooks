import { describe, it, expect } from "vitest";
import { cn } from "@/lib/utils";

describe("cn", () => {
  it("lets the caller's width, height, padding, radius and text size replace the default", () => {
    expect(cn("w-full h-9 px-3 rounded-lg text-sm border", "w-40 h-8 px-2 rounded-full text-xs")).toBe("border w-40 h-8 px-2 rounded-full text-xs");
  });
  it("keeps different families and variants apart", () => {
    expect(cn("w-full sm:w-40 px-3 py-2 gap-x-6 gap-y-1 rounded-t-lg text-muted-foreground", "max-w-xs rounded-md text-[11px]"))
      .toBe("w-full sm:w-40 px-3 py-2 gap-x-6 gap-y-1 rounded-t-lg text-muted-foreground max-w-xs rounded-md text-[11px]");
  });
  it("drops falsy parts", () => {
    expect(cn("a", false, null, undefined, "b")).toBe("a b");
  });
});
