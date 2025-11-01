'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

export default function StudioPage() {
  const params = useParams();
  const router = useRouter();
  const studioId = params.studioId as string;
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Redirect to setup page with role parameter
    const urlParams = new URLSearchParams(window.location.search);
    const role = urlParams.get('role') || 'guest';

    router.push(`/studio/${studioId}/setup?role=${role}`);
  }, [studioId, router]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-black">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-white text-lg">Loading studio...</p>
        </div>
      </div>
    );
  }

  return null;
}
