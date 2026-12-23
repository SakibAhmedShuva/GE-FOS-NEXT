import { destroySessionFromCookie, getSessionUser } from '@/lib/auth';
import { handleRouteError, jsonOk, writeAuditLog } from '@/lib/api-utils';

export async function POST() {
  try {
    const user = await getSessionUser();
    await destroySessionFromCookie();
    if (user) {
      await writeAuditLog({
        actor: user,
        action: 'AUTH_LOGOUT',
        entityType: 'user',
        entityId: user.id,
      });
    }
    return jsonOk({ loggedOut: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
