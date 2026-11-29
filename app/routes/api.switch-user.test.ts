import { afterEach, describe, expect, it, vi } from "vitest";
import { setCurrentUserId } from "~/lib/session";
import { action } from "./api.switch-user";

vi.mock("~/lib/session", () => ({
  setCurrentUserId: vi.fn().mockResolvedValue("test-session"),
}));

function switchRequest() {
  const url = new URL("http://localhost/api/switch-user?redirectTo=%2Fcourses");
  const request = new Request(url, {
    method: "POST",
    body: new URLSearchParams({ userId: "3" }),
  });
  return { request, url } as Parameters<typeof action>[0];
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("switch user", () => {
  it("rejects a production request before writing a session cookie", async () => {
    vi.stubEnv("DEV", false);

    await expect(action(switchRequest())).rejects.toMatchObject({ status: 404 });
    expect(setCurrentUserId).not.toHaveBeenCalled();
  });

  it("switches the user and returns to the same page in development", async () => {
    vi.stubEnv("DEV", true);
    const args = switchRequest();

    const response = await action(args);
    expect(setCurrentUserId).toHaveBeenCalledWith(args.request, 3);
    expect(response.headers.get("Location")).toBe("/courses");
    expect(response.headers.get("Set-Cookie")).toBe("test-session");
  });
});
