import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RatingCommentMarkdown } from "./rating-comment-markdown";

const render = (body: string) =>
  renderToStaticMarkup(createElement(RatingCommentMarkdown, { body }));

describe("rating comment Markdown", () => {
  it("renders accessible formatting within the existing page structure", () => {
    const markup = render(
      "# Details\n\n**Useful** and *clear*\nsecond line\n\n- A \x60code\x60 example\n\n> Well explained\n\n[Course](https://example.test/course)"
    );
    expect(markup).toContain("<p><strong>Details</strong></p>");
    expect(markup).toContain("<strong>Useful</strong>");
    expect(markup).toContain("<em>clear</em><br/>second line");
    expect(markup).toContain("<ul><li>A <code>code</code> example</li></ul>");
    expect(markup).toContain("<blockquote><p>Well explained</p></blockquote>");
    expect(markup).toContain(
      '<a href="https://example.test/course">Course</a>'
    );
  });

  it("renders raw HTML as text and permits neither active markup nor embedded media", () => {
    const markup = render(
      '<video src="https://example.test/movie"></video>\n\n![Image](https://example.test/image)\n\n<details>Content</details>'
    );
    expect(markup).toContain("&lt;video");
    expect(markup).toContain("&lt;details&gt;Content&lt;/details&gt;");
    expect(markup).not.toMatch(/<(img|video|details)\b/);
  });

  it("keeps text labels when rejecting unsafe link schemes or protocols", () => {
    const markup = render(
      "[one](javascript:example) [two](data:text/plain,example) [three](//example.test) [four](java&#x73;cript:example) [five](/courses)"
    );
    expect(markup).toContain("one two three four");
    expect(markup.match(/href=/g)).toHaveLength(1);
    expect(markup).toContain('<a href="/courses">five</a>');
  });
});
