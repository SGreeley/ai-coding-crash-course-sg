import { describe, expect, it } from "vitest";
import { parseCourseFeedback } from "./course-feedback";

function parse(values: Record<string, string>) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return parseCourseFeedback(formData);
}

describe("feedback form data", () => {
  it("includes only confirmed actions and ignores a blank comment", () => {
    expect(
      parse({
        publicComment: "Unconfirmed public draft",
        privateAction: "save",
        privateComment: "\r\n  ",
      })
    ).toEqual({ ok: true, operations: {} });
    expect(
      parse({
        publicAction: "remove",
        privateAction: "save",
        privateComment: "Saved\r\nsecond line",
        recipientId: "42",
        showName: "false",
      })
    ).toEqual({
      ok: true,
      operations: {
        publicComment: { action: "remove" },
        privateComment: { action: "save", body: "Saved\nsecond line" },
        recipientId: 42,
        showName: false,
      },
    });
  });

  it("rejects conflicting fields, invalid stars, and missing recipients", () => {
    const duplicate = new FormData();
    duplicate.append("rating", "3");
    duplicate.append("rating", "5");
    expect(parseCourseFeedback(duplicate)).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(parse({ rating: "4.5" })).toMatchObject({
      ok: false,
      field: "rating",
    });
    expect(
      parse({ privateAction: "save", privateComment: "For the instructor" })
    ).toMatchObject({
      ok: false,
      field: "privateComment",
    });
  });
});
