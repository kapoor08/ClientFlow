import policy from "./policy.cjs";
// Synthetic input for policy tests only; never used to measure the application.
export function fixtureReports(profile, time = new Date()) {
  const config = policy.configuration(profile);
  return policy.routes.flatMap((route) =>
    [0, 1, 2].map((run) => ({
      lighthouseVersion: policy.lighthouseVersion,
      requestedUrl: policy.origin + route,
      finalDisplayedUrl: policy.origin + route,
      fetchTime: new Date(time.getTime() - run * 1000).toISOString(),
      configSettings: {
        formFactor: profile,
        throttlingMethod: "simulate",
        screenEmulation: { mobile: profile === "mobile" },
      },
      categories: Object.fromEntries(
        ["performance", ...Object.keys(policy.categories)].map((name) => [name, { score: 1 }]),
      ),
      audits: Object.fromEntries(
        Object.entries(config.ci.assert.assertions)
          .filter(([id]) => !id.startsWith("categories:"))
          .map(([id, [, budget]]) => [
            id,
            "maxNumericValue" in budget
              ? { numericValue: 0 }
              : { score: 1, scoreDisplayMode: "binary" },
          ]),
      ),
    })),
  );
}
