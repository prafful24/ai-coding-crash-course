import { UserRole } from "~/db/schema";

// A path on this site. Browsers read "//host" and "/\host" as another site, and
// drop tabs and newlines first, so none of those may follow the first slash.
const LOCAL_PATH = /^\/(?![\s/\\])/;

/**
 * Where to send someone who has just logged in, or who opens the login or signup
 * page while logged in: the page they were heading to, or else their role's
 * starting page.
 */
export function getLandingPage(
  role: UserRole | undefined,
  redirectTo: string | null
): string {
  if (redirectTo !== null && LOCAL_PATH.test(redirectTo)) return redirectTo;

  return role === UserRole.Instructor ? "/instructor/analytics" : "/courses";
}
