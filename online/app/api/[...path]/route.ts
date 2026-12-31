import { env } from "cloudflare:workers";
import { handle } from "../../../lib/newsroom-api.mjs";

export const dynamic = "force-dynamic";

export async function GET(request: Request) { return handle(request, env.DB); }
export async function POST(request: Request) { return handle(request, env.DB); }
export async function PATCH(request: Request) { return handle(request, env.DB); }
