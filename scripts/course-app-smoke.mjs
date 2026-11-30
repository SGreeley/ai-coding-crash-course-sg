import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { createRequestHandler } from "react-router";

const scriptPath = fileURLToPath(import.meta.url);
const seedPath = fileURLToPath(new URL("seed.ts", import.meta.url));

function runNode(args, directory) {
  const result = spawnSync(process.execPath, args, {
    cwd: directory,
    env: { ...process.env, NODE_ENV: "production" },
    stdio: "inherit",
    timeout: 60_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `Node subprocess failed: ${args.at(-1)}`);
}

function readFixtures() {
  const database = new Database("data.db", {
    readonly: true,
    fileMustExist: true,
  });
  try {
    assert.equal(database.pragma("integrity_check", { simple: true }), "ok");
    assert.deepEqual(database.pragma("foreign_key_check"), []);
    const admin = database
      .prepare("SELECT email FROM users WHERE role = 'admin' LIMIT 1")
      .get();
    const courses = database
      .prepare(
        `SELECT courses.id, courses.slug, users.email
         FROM courses JOIN users ON users.id = courses.instructor_id
         WHERE courses.status = 'published' ORDER BY courses.id`
      )
      .all();
    const [course] = courses;
    const otherCourse = courses.find(({ email }) => email !== course?.email);
    assert.ok(
      admin && course && otherCourse,
      "Expected seeded staff and courses"
    );
    const students = database
      .prepare(
        `SELECT users.email, MIN(substr(enrollments.enrolled_at, 1, 10)) AS day
         FROM enrollments JOIN users ON users.id = enrollments.user_id
         WHERE enrollments.course_id = ? GROUP BY users.id ORDER BY day`
      )
      .all(course.id);
    const lesson = database
      .prepare(
        `SELECT lessons.id FROM lessons JOIN modules ON modules.id = lessons.module_id
         WHERE modules.course_id = ? ORDER BY modules.position, lessons.position LIMIT 1`
      )
      .get(course.id);
    assert.ok(
      students.length > 1 && lesson,
      "Expected enrolled students and a lesson"
    );
    return { admin, course, otherCourse, students, lesson };
  } finally {
    database.close();
  }
}

async function checkApp() {
  const { admin, course, otherCourse, students, lesson } = readFixtures();
  const build = await import("../build/server/index.js");
  const handle = createRequestHandler(build, "production");
  const origin = "http://localhost";
  const analytics = `/instructor/${course.id}/analytics`;
  const roster = `/instructor/${course.id}/students`;
  const coursePage = `/courses/${course.slug}`;

  async function logIn(email) {
    const response = await handle(
      new Request(origin + "/login", {
        method: "POST",
        body: new URLSearchParams({ email }),
      })
    );
    assert.equal(response.status, 302, "Seeded login should redirect");
    const cookie = response.headers.get("set-cookie");
    assert.ok(cookie, "Expected a session cookie");
    return cookie.split(";")[0];
  }

  async function read(path, cookie, status = 200) {
    const response = await handle(
      new Request(origin + path, {
        headers: cookie ? { Cookie: cookie } : {},
      })
    );
    assert.equal(response.status, status, path);
    return response;
  }

  async function html(path, cookie) {
    return (await (await read(path, cookie)).text()).replaceAll("<!-- -->", "");
  }

  const owner = await logIn(course.email);
  const administrator = await logIn(admin.email);
  const student = await logIn(students[0].email);
  const unrelatedInstructor = await logIn(otherCourse.email);
  const enrolled = new RegExp(`\\b${students.length} students enrolled\\b`);
  for (const staff of [owner, administrator]) {
    assert.match(await html(analytics, staff), enrolled);
    assert.match(await html(roster, staff), enrolled);
    const routeData = await read(analytics + ".data", staff);
    assert.match(
      routeData.headers.get("cache-control") ?? "",
      /private.*no-store/
    );
    const body = await routeData.text();
    assert.match(body, /enrollmentTotal/);
    assert.ok(!students.some(({ email }) => body.includes(email)));
  }
  assert.ok((await html("/admin/courses", administrator)).includes(analytics));
  await read(`/instructor/${otherCourse.id}/analytics.data`, administrator);
  for (const path of [
    analytics,
    analytics + ".data",
    roster,
    roster + ".data",
  ]) {
    await read(path, null, 401);
    await read(path, student, 403);
    await read(path, unrelatedInstructor, 403);
  }

  const day = students[0].day;
  const sameDay = `?start=${day}&end=${day}`;
  const filtered = await html(analytics + sameDay, owner);
  assert.match(filtered, /Monthly enrollments \(UTC\)/);
  assert.match(filtered, /Current lesson progress for selected students/);
  assert.ok(filtered.includes(roster + sameDay.replace("&", "&amp;")));
  const rosterPage = await html(roster + sameDay, owner);
  for (const { email, day: enrollmentDay } of students) {
    assert.equal(rosterPage.includes(email), enrollmentDay === day);
  }

  const start = `${Number(day.slice(0, 4)) - 6}-01-01`;
  const range = `?start=${start}&end=${day}`;
  const monthPages = range.replace("&", "&amp;");
  const firstPage = await html(analytics + range, owner);
  assert.match(firstPage, /Month page 1 of 2/);
  assert.equal(
    [...firstPage.matchAll(/<time dateTime="\d{4}-\d{2}"/g)].length,
    60
  );
  assert.ok(firstPage.includes(analytics + monthPages + "&amp;monthPage=2"));
  const secondPage = await html(analytics + range + "&monthPage=2", owner);
  assert.match(secondPage, /Month page 2 of 2/);
  assert.ok(secondPage.includes(analytics + monthPages));
  assert.ok(secondPage.includes(`dateTime="${day.slice(0, 7)}"`));

  assert.match(await html(coursePage), /Course ratings|rating|stars/i);
  assert.match(
    await html(`${coursePage}/lessons/${lesson.id}`, owner),
    /Questions &amp; Discussion/
  );
  await read(`/instructor/${course.id}/private-feedback`, owner);
  await read("/admin/feedback", administrator);
  console.log("Course app production smoke passed.");
}

if (process.argv[2] === "--check-seeded-app") {
  await checkApp();
} else {
  const tempRoot = realpathSync(tmpdir());
  const directory = mkdtempSync(join(tempRoot, "cadence-smoke-"));
  assert.equal(dirname(realpathSync(directory)), tempRoot);
  try {
    runNode(["--import", import.meta.resolve("tsx"), seedPath], directory);
    // Exiting the check subprocess releases the app's SQLite connection on Windows.
    runNode([scriptPath, "--check-seeded-app"], directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
