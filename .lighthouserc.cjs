const { configuration } = require("./scripts/quality/policy.cjs");
module.exports = configuration(process.env.CLIENTFLOW_QUALITY_PROFILE || "desktop");
