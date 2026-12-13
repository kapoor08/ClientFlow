import "@testing-library/jest-dom/vitest";
import { expect } from "vitest";
import * as axeMatchers from "vitest-axe/matchers";

// Wire vitest-axe's `toHaveNoViolations` matcher onto vitest's expect.
// Tests in tests/unit/a11y/*.test.tsx use this to assert WCAG compliance.
expect.extend(axeMatchers);
