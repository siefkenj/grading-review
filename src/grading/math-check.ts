/**
 * Checks of the grading site's math in Markdown text ($$inline$$, $$$display$$$): borrowed from the
 * canvas-quiz-stats userscript (userscript/src/rubric/validate.ts), unchanged but for not naming the grading site.
 */
// ---------------------------------------------------------------- description checks

export interface MathSegment {
    display: boolean;
    body: string;
}

/**
 * Split a description into its math segments, following the grading site's markdown:
 * `$$...$$` is inline math and `$$$...$$$` is display math. Returns an error message
 * instead if the delimiters don't pair up.
 */
export function mathSegments(d: string): { segments: MathSegment[]; error?: string } {
    const segments: MathSegment[] = [];
    let open: { len: number; at: number } | null = null;
    const re = /(?<!\\)\$+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(d))) {
        const len = m[0].length;
        if (len === 1) {
            return {
                segments,
                error: `A single "$" at character ${m.index + 1}. The grading site writes inline math as $$...$$ and display math as $$$...$$$; a single $ is not math (write \\$ for a literal dollar sign).`,
            };
        }
        if (len > 3) {
            return {
                segments,
                error: `"${m[0]}" at character ${m.index + 1}: use $$...$$ (inline) or $$$...$$$ (display), and put a space between adjacent math.`,
            };
        }
        if (!open) {
            open = { len, at: m.index + len };
        } else if (open.len === len) {
            segments.push({ display: len === 3, body: d.slice(open.at, m.index) });
            open = null;
        } else {
            return {
                segments,
                error: `Math opened with ${"$".repeat(open.len)} is closed with ${m[0]} at character ${m.index + 1}.`,
            };
        }
    }
    if (open) {
        return {
            segments,
            error: `Math opened with ${"$".repeat(open.len)} at character ${open.at - open.len + 1} is never closed.`,
        };
    }
    return { segments };
}

const CONTROL_CHARACTER_HINTS: Record<string, string> = {
    "\t": "a tab (\\t, as in \\text, \\times, \\to, \\theta)",
    "\f": "a form feed (\\f, as in \\frac)",
    "\b": "a backspace (\\b, as in \\beta, \\bar, \\begin)",
    "\r": "a carriage return (\\r, as in \\right, \\rho)",
    "\v": "a vertical tab (\\v, as in \\vec, \\varepsilon)",
};

export function descriptionErrors(d: string): string[] {
    const errors: string[] = [];
    const controls = d.replace(/\r\n/g, "\n").match(/[\u0000-\u0009\u000B-\u001F]/g);
    if (controls) {
        const kinds = [...new Set(controls)].map(
            (c) => CONTROL_CHARACTER_HINTS[c] ?? `the control character U+${c.charCodeAt(0).toString(16).padStart(4, "0")}`
        );
        errors.push(
            `Contains ${kinds.join(" and ")}. A LaTeX command probably lost its backslash to JSON escaping: in JSON, write every backslash twice, e.g. "\\\\frac", "\\\\text".`
        );
    }
    const delimiter = d.match(/(?<!\\)\\[()[\]]/);
    if (delimiter) {
        errors.push(
            `Contains "${delimiter[0]}". The grading site does not render \\( \\) or \\[ \\]; write inline math as $$...$$ and display math as $$$...$$$.`
        );
    }
    const { segments, error } = mathSegments(d);
    if (error) {
        errors.push(error);
    }
    for (const { body } of segments) {
        if (body.trim() === "") {
            errors.push("Contains empty math ($$ $$).");
            continue;
        }
        const unbalanced = braceBalance(body);
        if (unbalanced) {
            errors.push(`Unbalanced braces in the math "${body.trim().slice(0, 60)}": ${unbalanced}`);
        }
    }
    return errors;
}

export function descriptionWarnings(d: string): string[] {
    const warnings: string[] = [];
    const { segments } = mathSegments(d);
    for (const { body } of segments) {
        const shown = `"${body.trim().slice(0, 60)}"`;
        if (unescapedSetBrace(body)) {
            warnings.push(
                `The math ${shown} contains a "{" that does not start a LaTeX argument. In LaTeX, plain braces are invisible; write set braces as \\{ and \\}.`
            );
        }
        if (/\n/.test(body)) {
            warnings.push(
                `The math ${shown} contains a line break. Did a command like \\neq or \\nabla lose its backslash to JSON escaping ("\\n")?`
            );
        }
        if (/(^|[^\\a-zA-Z])(RR|ZZ|NN|QQ|CC)(?![a-zA-Z])/.test(body)) {
            warnings.push(`The math ${shown} looks like Typst; write \\mathbb{R}, \\mathbb{Z}, etc.`);
        }
        if (/(<=|>=|!=|=>|->)/.test(body)) {
            warnings.push(
                `The math ${shown} uses ASCII operators (<=, >=, !=, =>, ->); use \\le, \\ge, \\neq, \\Rightarrow, \\to.`
            );
        }
    }
    if (/\\n(?![a-zA-Z])/.test(d)) {
        warnings.push(
            'Contains a literal "\\n" (backslash, n). If you meant a line break, the JSON has one backslash too many.'
        );
    }
    return warnings;
}

/** Describe unbalanced `{ }` in LaTeX (ignoring `\{ \}`), or return null if balanced. */
function braceBalance(tex: string): string | null {
    let depth = 0;
    const s = tex.replace(/\\\\/g, "").replace(/\\[{}]/g, "");
    for (const ch of s) {
        if (ch === "{") {
            depth++;
        } else if (ch === "}") {
            if (--depth < 0) {
                return 'a "}" closes nothing.';
            }
        }
    }
    return depth > 0 ? `${depth} "{" never closed.` : null;
}

/** True if some `{` in the LaTeX is not the start of an argument (a likely set brace). */
function unescapedSetBrace(tex: string) {
    const s = tex.replace(/\\\\/g, "  ").replace(/\\[{}]/g, "  ");
    for (let k = 0; k < s.length; k++) {
        if (s[k] !== "{") {
            continue;
        }
        const before = s.slice(0, k);
        if (!/(\\[a-zA-Z]+\*?|[\^_}\]])\s*$/.test(before)) {
            return true;
        }
    }
    return false;
}
