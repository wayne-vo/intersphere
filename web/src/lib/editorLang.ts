import type { Extension } from "@codemirror/state";

/** Syntax highlighting by file name. Languages are loaded on demand so the editor chunk stays small. */
export async function languageFor(fileName: string): Promise<{ label: string; ext: Extension } | null> {
  const name = fileName.toLowerCase();
  const x = name.includes(".") ? name.split(".").pop()! : "";
  const legacy = async (label: string, load: () => Promise<Parameters<typeof import("@codemirror/language").StreamLanguage.define>[0]>) => {
    const [{ StreamLanguage }, mode] = await Promise.all([import("@codemirror/language"), load()]);
    return { label, ext: StreamLanguage.define(mode) };
  };

  if (["md", "markdown", "mdx"].includes(x) || ["readme", "changelog", "contributing"].includes(name)) {
    const [{ markdown, markdownLanguage }, { languages }] = await Promise.all([import("@codemirror/lang-markdown"), import("./editorCodeLangs")]);
    return { label: "Markdown", ext: markdown({ base: markdownLanguage, codeLanguages: languages }) };
  }
  if (["json", "jsonc", "json5", "webmanifest"].includes(x) || name === ".prettierrc" || name === ".eslintrc") {
    const { json } = await import("@codemirror/lang-json");
    return { label: "JSON", ext: json() };
  }
  if (["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx"].includes(x)) {
    const { javascript } = await import("@codemirror/lang-javascript");
    const typescript = x.includes("t") && x !== "cjs" && x !== "mjs";
    return { label: typescript ? "TypeScript" : "JavaScript", ext: javascript({ typescript, jsx: x.endsWith("x") }) };
  }
  if (["py", "pyw"].includes(x)) {
    const { python } = await import("@codemirror/lang-python");
    return { label: "Python", ext: python() };
  }
  if (["yml", "yaml"].includes(x)) {
    const { yaml } = await import("@codemirror/lang-yaml");
    return { label: "YAML", ext: yaml() };
  }
  if (["html", "htm", "xhtml", "vue", "svelte", "astro"].includes(x)) {
    const { html } = await import("@codemirror/lang-html");
    return { label: "HTML", ext: html() };
  }
  if (["css", "scss", "sass", "less"].includes(x)) {
    const { css } = await import("@codemirror/lang-css");
    return { label: "CSS", ext: css() };
  }
  if (["xml", "svg", "plist", "xsd", "xsl", "rss", "atom", "kml", "gpx"].includes(x)) {
    const { xml } = await import("@codemirror/lang-xml");
    return { label: "XML", ext: xml() };
  }
  if (x === "sql") {
    const { sql } = await import("@codemirror/lang-sql");
    return { label: "SQL", ext: sql() };
  }
  if (["sh", "bash", "zsh", "ksh"].includes(x) || [".bashrc", ".zshrc", ".profile", ".bash_profile", ".bash_aliases", "crontab"].includes(name))
    return legacy("Shell", async () => (await import("@codemirror/legacy-modes/mode/shell")).shell);
  if (x === "toml" || name === "cargo.lock" || name === "poetry.lock") return legacy("TOML", async () => (await import("@codemirror/legacy-modes/mode/toml")).toml);
  if (["ini", "cfg", "cnf", "conf", "properties", "env", "service", "timer", "socket", "mount", "desktop", "editorconfig", "gitconfig", "npmrc"].includes(x) || name === ".env" || name.startsWith(".env."))
    return name.includes("nginx") || x === "nginx"
      ? legacy("Nginx", async () => (await import("@codemirror/legacy-modes/mode/nginx")).nginx)
      : legacy("INI", async () => (await import("@codemirror/legacy-modes/mode/properties")).properties);
  if (x === "nginx") return legacy("Nginx", async () => (await import("@codemirror/legacy-modes/mode/nginx")).nginx);
  if (x === "dockerfile" || x === "containerfile" || name === "dockerfile" || name === "containerfile" || name.startsWith("dockerfile."))
    return legacy("Dockerfile", async () => (await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile);
  if (["diff", "patch"].includes(x)) return legacy("Diff", async () => (await import("@codemirror/legacy-modes/mode/diff")).diff);
  if (x === "go") return legacy("Go", async () => (await import("@codemirror/legacy-modes/mode/go")).go);
  if (x === "rs") return legacy("Rust", async () => (await import("@codemirror/legacy-modes/mode/rust")).rust);
  if (x === "lua") return legacy("Lua", async () => (await import("@codemirror/legacy-modes/mode/lua")).lua);
  if (x === "rb" || name === "gemfile" || name === "vagrantfile") return legacy("Ruby", async () => (await import("@codemirror/legacy-modes/mode/ruby")).ruby);
  if (x === "pl" || x === "pm") return legacy("Perl", async () => (await import("@codemirror/legacy-modes/mode/perl")).perl);
  if (x === "swift") return legacy("Swift", async () => (await import("@codemirror/legacy-modes/mode/swift")).swift);
  if (["ps1", "psm1", "psd1"].includes(x)) return legacy("PowerShell", async () => (await import("@codemirror/legacy-modes/mode/powershell")).powerShell);
  const clike: Record<string, [string, "c" | "cpp" | "java" | "csharp" | "kotlin" | "scala" | "dart"]> = {
    c: ["C", "c"], h: ["C", "c"], cc: ["C++", "cpp"], cpp: ["C++", "cpp"], hpp: ["C++", "cpp"], java: ["Java", "java"],
    cs: ["C#", "csharp"], kt: ["Kotlin", "kotlin"], kts: ["Kotlin", "kotlin"], scala: ["Scala", "scala"], dart: ["Dart", "dart"],
  };
  if (clike[x]) {
    const [label, key] = clike[x];
    return legacy(label, async () => (await import("@codemirror/legacy-modes/mode/clike"))[key]);
  }
  return null;
}
