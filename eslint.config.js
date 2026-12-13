// Lint rules. The rules that tools can check are listed in
// docs/05_development/01_coding_rules.md「2-1. 道具で守らせる決まり」.
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

// Which modules each module may import. See
// docs/04_design/02_internal/00_internal_design.md「3-2. 呼び方の決まり」.
// Entries and the mail pipeline go through ops only, so neither the screen nor
// MCP can skip the checks that ops applies.
const moduleImportRules = [
  { files: ["src/entry/**"], forbidden: ["store", "external", "pipeline"] },
  { files: ["src/pipeline/**"], forbidden: ["store", "external", "entry"] },
  { files: ["src/ops/**"], forbidden: ["entry", "pipeline"] },
  {
    files: ["src/store/**"],
    forbidden: ["entry", "pipeline", "ops", "external"],
  },
  {
    files: ["src/external/**"],
    forbidden: ["entry", "pipeline", "ops", "store"],
  },
  {
    files: ["src/shared/**"],
    forbidden: ["entry", "pipeline", "ops", "store", "external"],
  },
  {
    files: ["web/**"],
    forbidden: ["entry", "pipeline", "ops", "store", "external", "worker"],
  },
];

function forbidModules(names) {
  return {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            regex: `(^|/)(${names.join("|")})(/|\\.ts$|$)`,
            message:
              "This module may not import that module. See the calling rules in the internal design (3-2).",
          },
        ],
      },
    ],
  };
}

// A to-do comment must name an Issue, as TODO(#12), so it is not forgotten.
const todoNeedsIssue = {
  meta: { type: "problem", schema: [] },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (/\b(TODO|FIXME)\b(?!\(#\d+\))/.test(comment.value)) {
            context.report({
              loc: comment.loc,
              message:
                "Write TODO or FIXME with an Issue number, as TODO(#12).",
            });
          }
        }
      },
    };
  },
};

export default defineConfig(
  {
    ignores: [
      "node_modules/",
      "dist/",
      ".wrangler/",
      "coverage/",
      "docs/",
      "memo/",
      // Setup scripts run once by Node, outside the Worker's types.
      "scripts/",
      // Files served as they are: the service worker runs outside the app's types.
      "web/public/",
      // The website's pages and their scripts, served as they are, and the
      // built site (scripts/build-site.mjs).
      "site/public/",
      "site/dist/",
      "worker-configuration.d.ts",
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["eslint.config.js"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { local: { rules: { "todo-needs-issue": todoNeedsIssue } } },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      // Assertions are allowed only inside functions that check a shape at a
      // boundary, with a disable comment that gives the reason.
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        { assertionStyle: "never" },
      ],
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        {
          considerDefaultExhaustiveForUnions: false,
          requireDefaultForNonUnion: false,
        },
      ],
      "no-console": "error",
      "no-restricted-properties": [
        "error",
        {
          object: "Date",
          property: "now",
          message: "Use the clock in shared, so tests can move time.",
        },
        {
          object: "Math",
          property: "random",
          message: "Use crypto.getRandomValues.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: "Use the clock in shared, so tests can move time.",
        },
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "Do not put raw HTML into the screen.",
        },
      ],
      "local/todo-needs-issue": "error",
    },
  },
  {
    files: ["eslint.config.js"],
    extends: [tseslint.configs.disableTypeChecked],
  },
  ...moduleImportRules.map(({ files, forbidden }) => ({
    files,
    rules: forbidModules(forbidden),
  })),
  {
    // The clock is the one place that reads the real time.
    files: ["src/shared/clock.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "Math",
          property: "random",
          message: "Use crypto.getRandomValues.",
        },
      ],
      "no-restricted-syntax": "off",
    },
  },
);
