const origin = "http://127.0.0.1:3187";
const lighthouseVersion = "13.6.0";
const routes = ["/", "/pricing", "/features", "/about", "/contact"];
const profiles = {
  desktop: { performance: 0.85, fcp: 2000, lcp: 2500, tbt: 300 },
  mobile: { performance: 0.85, fcp: 2000, lcp: 2500, tbt: 300 },
};
const categories = { accessibility: 0.95, "best-practices": 0.9, seo: 0.95 };
const metrics = {
  "first-contentful-paint": "fcp",
  "largest-contentful-paint": "lcp",
  "total-blocking-time": "tbt",
};
const requiredAudits = [
  "color-contrast",
  "document-title",
  "html-has-lang",
  "image-alt",
  "label",
  "button-name",
  "link-name",
];
function configuration(profile) {
  if (!Object.hasOwn(profiles, profile))
    throw new Error("Select mobile or desktop quality profile.");
  const thresholds = profiles[profile];
  const minimum = (minScore) => ["error", { minScore, aggregationMethod: "median" }];
  const maximum = (maxNumericValue) => ["error", { maxNumericValue, aggregationMethod: "median" }];
  return {
    ci: {
      collect: {
        url: routes.map((route) => origin + route),
        numberOfRuns: 3,
        startServerCommand: "node scripts/quality/server.mjs",
        startServerReadyPattern: "CF092_READY",
        startServerReadyTimeout: 900000,
        settings: {
          ...(profile === "desktop" ? { preset: "desktop" } : {}),
          formFactor: profile,
          throttlingMethod: "simulate",
          onlyCategories: ["performance", ...Object.keys(categories)],
        },
      },
      assert: {
        assertions: {
          "categories:performance": minimum(thresholds.performance),
          ...Object.fromEntries(
            Object.entries(categories).map(([name, score]) => [
              "categories:" + name,
              minimum(score),
            ]),
          ),
          ...Object.fromEntries(
            Object.entries(metrics).map(([name, key]) => [name, maximum(thresholds[key])]),
          ),
          "cumulative-layout-shift": maximum(0.1),
          ...Object.fromEntries(
            requiredAudits.map((name) => [
              name,
              ["error", { minScore: 1, aggregationMethod: "pessimistic" }],
            ]),
          ),
        },
      },
    },
  };
}
module.exports = {
  origin,
  lighthouseVersion,
  routes,
  profiles,
  categories,
  metrics,
  requiredAudits,
  configuration,
};
