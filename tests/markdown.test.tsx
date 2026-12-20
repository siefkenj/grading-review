import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GsMarkdown } from "../src/grading/markdown";

const html = (text: string) => renderToStaticMarkup(<GsMarkdown text={text} />);

describe("GsMarkdown", () => {
    it("renders underscore emphasis, but not underscores inside words or math", () => {
        const out = html("_Note:_ __Only__ the base case; not snake_case or a_b_c, nor $$x_1 + y_2$$.");
        expect(out).toContain("<em>Note:</em>");
        expect(out).toContain("<strong>Only</strong>");
        expect(out).toContain("snake_case");
        expect(out).toContain("a_b_c");
        expect(out.match(/<em>/g)).toHaveLength(1);
    });

    it("lets underscore emphasis hold a word with an underscore, not run into code, nor split a word in any alphabet", () => {
        expect(html("_see my_var_ and __snake_case__")).toContain("<em>see my_var</em> and <strong>snake_case</strong>");
        const code = html("_try `foo_` bar");
        expect(code).toContain("<code>foo_</code>");
        expect(code).not.toContain("<em>");
        expect(html("é_y_é")).not.toContain("<em>");
    });
});
