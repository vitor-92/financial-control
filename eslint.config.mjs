import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  ...nextVitals,
  ...nextTs,
  { ignores: [".next/**", "node_modules/**", "drizzle/**", "data/**", "dist/**", "src-tauri/target/**", "next-env.d.ts"] },
  {
    rules: {
      // Money safety: parseFloat on amounts is how cents bugs are born. Use core/money.
      "no-restricted-globals": ["error", { name: "parseFloat", message: "Use parseBRL/toCents from @/core/money." }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
];

export default config;
