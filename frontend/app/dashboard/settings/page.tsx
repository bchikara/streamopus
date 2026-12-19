import { Suspense } from 'react';
import { SettingsPage } from '@/components/tape/settings/SettingsPage';

export default function Page() {
  return <Suspense fallback={null}><SettingsPage /></Suspense>;
}
