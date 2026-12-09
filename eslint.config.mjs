import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// The Super Admin console never renders member data (names, mobiles, visits,
// bills, measurements). Enforced by lint, not by convention.
const MEMBER_DATA_MODULES = [
  "@/features/members/*",
  "@/features/member/*",
  "@/features/attendance/*",
  "@/features/billing/*",
  "@/features/nutrition/*",
  "@/features/club/*",
  "@/features/reports/*",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // `const { secret, ...safe } = row` is how a field is deliberately left out.
      "@typescript-eslint/no-unused-vars": ["warn", { ignoreRestSiblings: true }],
    },
  },
  {
    files: ["app/platform/**", "features/platform/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: MEMBER_DATA_MODULES,
              message: "The Super Admin console never reads or renders member data.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Archived EMR code, not built
    "_removed-emr/**",
    // Guidebook build scripts (plain Node)
    "docs/**",
  ]),
]);

export default eslintConfig;
