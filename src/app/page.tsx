import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

export default async function HomePage() {
  const cookieStore = await cookies();
  const hasSession =
    cookieStore.has('amoge_session') ||
    cookieStore.has('better-auth.session_token') ||
    cookieStore.has('__Secure-better-auth.session_token');

  if (hasSession) {
    redirect('/projects');
  }

  redirect('/login');
}
