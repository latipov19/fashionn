import { describe, expect, it } from "vitest";
import config from "../../next.config";

describe("security headers", () => {
  it("allows the camera on every page, so /try-on works when it is opened from a link", async () => {
    const rules = (await config.headers?.()) ?? [];
    const policies = rules.flatMap((rule) => rule.headers.filter((header) => header.key === "Permissions-Policy").map((header) => ({ source: rule.source, value: header.value })));
    expect(policies.some((policy) => policy.source === "/:path*")).toBe(true);
    for (const policy of policies) {
      // This site only: an embedded page from elsewhere never gets the camera.
      expect(policy.value).toContain("camera=(self)");
      expect(policy.value).toContain("microphone=()");
      expect(policy.value).toContain("geolocation=()");
    }
  });

  it("keeps the site out of other sites' frames", async () => {
    const rules = (await config.headers?.()) ?? [];
    const everywhere = rules.find((rule) => rule.source === "/:path*");
    expect(everywhere?.headers).toContainEqual({ key: "X-Frame-Options", value: "DENY" });
  });
});
