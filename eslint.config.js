import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig(
  // .claude/ holds Claude Code's worktrees: whole copies of the repo, each linted in its own.
  // examples/ are apps of their own, each with its own package.json and installs.
  {
    ignores: ["**/node_modules/**", "**/dist/**", "**/.next/**", ".claude/**", "examples/**"],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // `_name` marks a value left unused on purpose, such as a field dropped from a rest pattern.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
      // A started promise nobody waits for is said with `void`: the conversation runs on them.
      "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: true }],
      // `() => res.end()` and `return send(...)` hand back a void on purpose: a style, not a bug.
      "@typescript-eslint/no-confusing-void-expression": "off",
      // The engine's failures are a record by role, handed out whole as status().errors.
      "@typescript-eslint/no-dynamic-delete": "off",
    },
  },
  {
    // A test's agent is an async generator to be an Agent, with nothing of its own to wait for.
    files: ["**/*.test.ts"],
    rules: { "@typescript-eslint/require-await": "off" },
  },
  {
    files: ["**/*.js", "**/*.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
);
