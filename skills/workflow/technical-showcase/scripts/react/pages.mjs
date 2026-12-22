import { build } from "vite"
import tailwind from "@tailwindcss/vite"
import { viteSingleFile } from "vite-plugin-singlefile"
import { readFile, writeFile, mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../", import.meta.url))
process.chdir(root)
const names = ["comparison", "process", "capability"]
const requested = process.argv.slice(2)
const license = await readFile("components/ui/LICENSE.md", "utf8")
await mkdir("dist", { recursive: true })
for (const name of requested.length ? requested : names) {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw Error("Invalid template name")
  const result = await build({
    root, configFile: false, publicDir: false, base: "./", logLevel: "warn",
    plugins: [tailwind(), viteSingleFile(), {
      name: "showcase-template",
      transformIndexHtml: { order: "pre", handler: html =>
        html.replace("/templates/entry.tsx", "/templates/" + name + "/index.tsx") }
    }],
    build: {
      write: false, reportCompressedSize: false, assetsInlineLimit: () => true,
      rollupOptions: {
        onwarn(warning, defaultHandler) {
          if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.message.includes("use client")) return
          defaultHandler(warning)
        }
      }
    }
  })
  const files = result.output
  if (files.length !== 1 || files[0].fileName !== "index.html") throw Error("External assets in " + name)
  const html = files[0].source.replace("</head>", "<!-- shadcn/ui\n" + license + "-->\n</head>")
  await writeFile("dist/" + name + ".html", html)
  console.log("dist/" + name + ".html")
}
