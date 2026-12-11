import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aiInstructions } from "./src/instructions";

/**
 * Builds dist/review.html: one file, its scripts and styles inline, so that it works opened from
 * disk (file://) and can be sent in a zip. The AI instructions go near its top, as text.
 *
 * `npm run dev` serves the page at http://localhost:5173/review.html, with a review folder's files
 * beside it (REVIEW_DIR), as if the page were in that folder; and acts as the agent's server, writing
 * the feedback the page sends into that folder.
 *
 * The page is src/review.html (src is Vite's root). `npm test` runs the tests in tests/ (Vitest reads
 * its settings, `test`, from here too).
 */
const here = (...parts: string[]) => path.join(path.dirname(fileURLToPath(import.meta.url)), ...parts);

export default defineConfig(({ mode }) => ({
    root: here("src"),
    base: "./",
    plugins: [instructions(), singleFile(), reviewFolder(process.env.REVIEW_DIR ?? null)],
    // All interfaces, so it is reachable from outside a dev container.
    server: { port: 5173, strictPort: true, host: "0.0.0.0" },
    build: {
        outDir: here("dist"),
        emptyOutDir: true,
        modulePreload: false,
        cssCodeSplit: false,
        assetsInlineLimit: Infinity,
        chunkSizeWarningLimit: 10_000,
        rollupOptions: { input: here("src", "review.html"), output: { inlineDynamicImports: true } },
    },
    define: { "process.env.NODE_ENV": JSON.stringify(mode === "development" ? "development" : "production") },
    test: { dir: here("tests"), include: ["**/*.test.{ts,tsx}"], environment: "node" },
}));

function instructions(): Plugin {
    return {
        name: "ai-instructions",
        transformIndexHtml(html) {
            // Where the page is published (the GitHub Pages build sets PAGES_URL), for the instructions to give the link.
            const text = aiInstructions(process.env.PAGES_URL || undefined);
            if (/<\/script|<!--/i.test(text)) {
                throw new Error("The AI instructions can't contain </script or <!-- (they sit inside a <script> element).");
            }
            return html.replace("<!--AI-INSTRUCTIONS-->", () => text);
        },
    };
}

function singleFile(): Plugin {
    return {
        name: "single-file",
        apply: "build",
        enforce: "post",
        generateBundle(_options, bundle) {
            const html = Object.values(bundle).find((f) => f.type === "asset" && f.fileName.endsWith(".html"));
            if (!html || html.type !== "asset") return;
            let page = String(html.source);
            for (const [name, file] of Object.entries(bundle)) {
                if (file.type === "chunk" && file.isEntry) {
                    // Inside a <script>, "</script" would end it, and "<!--" changes how it is read.
                    const code = file.code.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
                    page = page.replace(new RegExp(`<script type="module" crossorigin src="[^"]*${escape(file.fileName)}"></script>`), () => `<script type="module">\n${code}\n</script>`);
                    delete bundle[name];
                } else if (file.type === "asset" && file.fileName.endsWith(".css")) {
                    page = page.replace(new RegExp(`<link rel="stylesheet" crossorigin href="[^"]*${escape(file.fileName)}">`), () => `<style>\n${String(file.source)}\n</style>`);
                    delete bundle[name];
                }
            }
            html.source = page;
        },
    };
}
/**
 * In the dev server: the files of review folder `dir` (ai-grading.js, the PDF, grading-feedback.json)
 * at the page's side, read afresh each time; and / opens the page. Without a folder, only the page.
 */
function reviewFolder(dir: string | null): Plugin {
    const root = dir === null ? null : path.resolve(dir);
    return {
        name: "review-folder",
        apply: "serve",
        configureServer(server) {
            server.config.logger.info(root ? `  Review folder: ${root}` : "  No review folder: set REVIEW_DIR to one (REVIEW_DIR=path/to/folder npm run dev).");
            server.middlewares.use((req, res, next) => {
                const url = new URL(req.url ?? "/", "http://localhost");
                if (url.pathname === "/") {
                    res.writeHead(302, { Location: "/review.html" }).end();
                    return;
                }
                if (root === null) {
                    next();
                    return;
                }
                // The agent's server protocol (see the AI instructions): the page sends its feedback here.
                if (url.pathname === "/agent/hello") {
                    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify({ agent: "the dev server", version: 1 }));
                    return;
                }
                if (url.pathname === "/agent/feedback" && req.method === "POST") {
                    const chunks: Buffer[] = [];
                    req.on("data", (c: Buffer) => chunks.push(c));
                    req.on("end", () => {
                        const body = Buffer.concat(chunks).toString("utf8");
                        try {
                            JSON.parse(body);
                        } catch {
                            res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "not JSON" }));
                            return;
                        }
                        const target = path.join(root, "grading-feedback.json");
                        fs.writeFileSync(`${target}.tmp`, body);
                        fs.renameSync(`${target}.tmp`, target);
                        server.config.logger.info(`  Feedback received: ${target}`, { timestamp: true });
                        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
                    });
                    return;
                }
                const file = path.join(root, decodeURIComponent(url.pathname));
                if (!file.startsWith(root + path.sep) || file.endsWith(".html") || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
                    next();
                    return;
                }
                const types: Record<string, string> = { ".js": "text/javascript", ".json": "application/json", ".pdf": "application/pdf" };
                res.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
                fs.createReadStream(file).pipe(res);
            });
        },
    };
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
