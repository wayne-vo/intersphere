import { LanguageDescription, LanguageSupport, StreamLanguage } from "@codemirror/language";

/** Languages for fenced code blocks inside Markdown (```bash … ```), loaded only when used. */
export const languages = [
  LanguageDescription.of({ name: "JavaScript", alias: ["js", "jsx", "node"], load: async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true }) }),
  LanguageDescription.of({ name: "TypeScript", alias: ["ts", "tsx"], load: async () => (await import("@codemirror/lang-javascript")).javascript({ typescript: true, jsx: true }) }),
  LanguageDescription.of({ name: "JSON", alias: ["json5", "jsonc"], load: async () => (await import("@codemirror/lang-json")).json() }),
  LanguageDescription.of({ name: "Python", alias: ["py"], load: async () => (await import("@codemirror/lang-python")).python() }),
  LanguageDescription.of({ name: "YAML", alias: ["yml"], load: async () => (await import("@codemirror/lang-yaml")).yaml() }),
  LanguageDescription.of({ name: "HTML", alias: ["htm", "xhtml"], load: async () => (await import("@codemirror/lang-html")).html() }),
  LanguageDescription.of({ name: "CSS", alias: ["scss", "less"], load: async () => (await import("@codemirror/lang-css")).css() }),
  LanguageDescription.of({ name: "XML", alias: ["svg"], load: async () => (await import("@codemirror/lang-xml")).xml() }),
  LanguageDescription.of({ name: "SQL", load: async () => (await import("@codemirror/lang-sql")).sql() }),
  LanguageDescription.of({
    name: "Shell",
    alias: ["sh", "bash", "zsh", "shell", "console"],
    load: async () => new LanguageSupport(StreamLanguage.define((await import("@codemirror/legacy-modes/mode/shell")).shell)),
  }),
  LanguageDescription.of({ name: "TOML", load: async () => new LanguageSupport(StreamLanguage.define((await import("@codemirror/legacy-modes/mode/toml")).toml)) }),
  LanguageDescription.of({ name: "INI", alias: ["conf", "env", "properties"], load: async () => new LanguageSupport(StreamLanguage.define((await import("@codemirror/legacy-modes/mode/properties")).properties)) }),
  LanguageDescription.of({ name: "Dockerfile", alias: ["docker"], load: async () => new LanguageSupport(StreamLanguage.define((await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile)) }),
  LanguageDescription.of({ name: "Nginx", load: async () => new LanguageSupport(StreamLanguage.define((await import("@codemirror/legacy-modes/mode/nginx")).nginx)) }),
  LanguageDescription.of({ name: "Diff", alias: ["patch"], load: async () => new LanguageSupport(StreamLanguage.define((await import("@codemirror/legacy-modes/mode/diff")).diff)) }),
];
