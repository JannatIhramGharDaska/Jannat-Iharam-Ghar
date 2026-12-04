import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Bell } from 'lucide-react';
import { currentAdmin } from '@/lib/auth';
import NotificationSettings from './NotificationSettings';

export default async function NotificationsPage() {
  if (!(await currentAdmin())) redirect('/admin/login?next=%2Fadmin%2Fnotifications');
  return (
    <main className="jig-notification-settings mx-auto min-h-[55vh] max-w-2xl px-4 py-8 sm:py-12">
      <style>{'body:has(.jig-notification-settings) [data-floating-whatsapp] { display: none; }'}</style>
      <Link href="/admin/dashboard" className="text-sm font-semibold text-[#e7cc8a] hover:underline">
        ← Admin dashboard
      </Link>
      <section className="mt-5 rounded-2xl border border-[#72572b] bg-[#111] p-5 text-zinc-100 sm:p-8">
        <Bell className="mb-3 size-6 text-[#f5d480]" aria-hidden="true" />
        <h1 className="text-2xl font-bold text-[#f5d480]">Order notifications</h1>
        <NotificationSettings />
      </section>
    </main>
  );
}
