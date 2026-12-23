import { requireAuth } from '@/lib/auth-guard';
import { handleRouteError, jsonOk } from '@/lib/api-utils';

export async function GET() {
  try {
    const user = await requireAuth();
    return jsonOk({ user });
  } catch (err) {
    return handleRouteError(err);
  }
}
