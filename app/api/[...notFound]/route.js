import { NextResponse } from "next/server";

/**
 * JSON 404 for unknown /api/* paths (instead of the HTML not-found page).
 * Next resolves static and more specific dynamic segments before an optional
 * top-level catch-all, so this never shadows a real route handler.
 */
function notFound() {
    return NextResponse.json({ success: false, message: "Not found" }, { status: 404 });
}

export const dynamic = "force-dynamic";
export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
export const HEAD = notFound;
export const OPTIONS = notFound;
