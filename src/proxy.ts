import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { sanitizeLoginNextPath } from "@/lib/injury-prefill";

const PUBLIC_EXACT_PATHS = new Set(["/login", "/register", "/privacy", "/demo", "/parent"]);

const PUBLIC_PREFIX_PATHS = [
  "/rehab-portal",
  "/parent/",
  "/consent/",
  "/a/",
  "/auth/",
  "/tg-coach",
  "/api/rehab-portal/",
  "/api/parent/",
  "/api/tg-coach",
  "/api/telegram/webhook",
  "/api/billing/webhook/",
  "/api/cron/",
];

function isPublicPath(path: string): boolean {
  if (PUBLIC_EXACT_PATHS.has(path)) return true;
  return PUBLIC_PREFIX_PATHS.some((prefix) => path.startsWith(prefix));
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;

  // Публічні сторінки та зовнішні інтеграції (портали, вебхуки з підписами, cron з CRON_SECRET)
  if (isPublicPath(path)) {
    if (user && (path === "/login" || path === "/register")) {
      const nextParam = sanitizeLoginNextPath(request.nextUrl.searchParams.get("next"));
      return NextResponse.redirect(new URL(nextParam, request.url));
    }
    return response;
  }

  // Захищені API маршрути: повертаємо 401 JSON замість HTML-редіректу на /login
  if (!user) {
    if (
      path === "/" &&
      (request.cookies.has("rehab_device_session") ||
        request.cookies.has("rehab_player_session"))
    ) {
      return NextResponse.redirect(new URL("/rehab-portal", request.url));
    }
    if (path.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const loginUrl = new URL("/login", request.url);
    if (path !== "/" && path !== "/login") {
      loginUrl.searchParams.set("next", `${path}${request.nextUrl.search}`);
    }
    return NextResponse.redirect(loginUrl);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|manifest.json|sw.js|logo-chr.png|hero-bg.jpg|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
