import React, { useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useApp } from '../../context/AppContext';
import { savePendingReturnPath } from '../../lib/authedFetch';

/**
 * Guards all `/dashboard*` routes.
 * - Shows a calm loading state while Firebase Auth initializes (prevents flicker).
 * - Saves the requested protected path safely and redirects unauthenticated users to `/login`.
 */
export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { currentUser, loading } = useAuth();
  const { navigate } = useApp();

  useEffect(() => {
    if (!loading && !currentUser) {
      savePendingReturnPath(window.location.pathname);
      if (window.location.pathname !== '/login') {
        window.history.replaceState({}, '', '/login');
      }
      navigate('/login');
    }
  }, [loading, currentUser, navigate]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F7F7F8] flex flex-col items-center justify-center p-6">
        <div className="bg-white border border-gray-200 rounded-2xl px-8 py-6 shadow-xs flex flex-col items-center gap-3 text-center max-w-sm w-full">
          <Loader2 size={28} className="animate-spin text-[#D9571A]" />
          <div className="text-sm font-semibold text-gray-900">অ্যাকাউন্ট যাচাই করা হচ্ছে...</div>
          <p className="text-xs text-gray-500">অনুগ্রহ করে এক মুহূর্ত অপেক্ষা করুন।</p>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return null;
  }

  return <>{children}</>;
}
