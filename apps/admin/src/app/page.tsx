import { redirect } from 'next/navigation';

/** The panel starts at the dashboard; the panel layout sends signed-out visitors to /login. */
export default function AdminHomePage(): never {
  redirect('/dashboard');
}
