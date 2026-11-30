import { RouterContextProvider } from "react-router";
import { setCurrentUserId } from "~/lib/session";

export async function instructorCourseRequest(
  courseId: number,
  route: "analytics" | "students",
  userId: number | null,
  query = "",
  suffix = ".data"
) {
  const path = `/instructor/${courseId}/${route}`;
  const url = new URL(`${path}${query}`, "http://localhost");
  const requestUrl = new URL(`${path}${suffix}${url.search}`, url);
  const headers = new Headers();
  if (userId !== null) {
    const cookie = await setCurrentUserId(new Request(requestUrl), userId);
    headers.set("Cookie", cookie.split(";")[0]);
  }

  return {
    context: new RouterContextProvider(),
    params: { courseId: String(courseId) },
    pattern: `/instructor/:courseId/${route}`,
    request: new Request(requestUrl, { headers }),
    url,
  };
}
