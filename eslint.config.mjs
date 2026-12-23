import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const tauriDialog = "O plugin de diálogo do Tauri troca esta função por uma assíncrona. Use ask() de @/components/ui/ask.";

export default tseslint.config(
  { ignores: [".next/**", "**/dist/**", "**/target/**", "src-tauri/gen/**", "node_modules/**"] },
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "parseFloat", message: "Valores vão como texto para o Rust, que converte em centavos." },
        { name: "confirm", message: tauriDialog },
        { name: "alert", message: tauriDialog },
      ],
      "no-restricted-properties": ["error", { object: "window", property: "confirm", message: tauriDialog }, { object: "window", property: "alert", message: tauriDialog }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
);
