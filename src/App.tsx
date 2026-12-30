import { useState, useEffect, useRef } from 'react';
import { HelmetProvider } from 'react-helmet-async';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { Navbar } from './components/Navbar';
import { BottomNav } from './components/BottomNav';
import { DesktopSidebar } from './components/DesktopSidebar';
import { usePushNotification } from './hooks/usePushNotification';
import { useRefillReminder } from './hooks/useRefillReminder';

import { InstallAppPopup } from './components/InstallAppPopup';
import { GoogleAuthOnboardingModal } from './components/GoogleAuthOnboardingModal';
import { CookieConsent } from './components/CookieConsent';
import { trackPageView } from './lib/analytics';
import { SplashScreen } from './screens/SplashScreen';
import { OnboardingScreen } from './screens/OnboardingScreen';
import { AuthScreen } from './screens/AuthScreen';
import { HomeScreen } from './screens/HomeScreen';
import { MedicineDetailScreen } from './screens/MedicineDetailScreen';
import { SearchScreen } from './screens/SearchScreen';
import { PlaceOrderScreen } from './screens/PlaceOrderScreen';
import { PrescriptionsScreen } from './screens/PrescriptionsScreen';
import { OrdersScreen } from './screens/OrdersScreen';
import { OrderTrackingScreen } from './screens/OrderTrackingScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { ProfileEditScreen } from './screens/ProfileEditScreen';
import { ManageAddressesScreen } from './screens/ManageAddressesScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { NotificationsScreen } from './screens/NotificationsScreen';
import { OrderSuccessScreen } from './screens/OrderSuccessScreen';
import { TermsOfServiceScreen } from './screens/TermsOfServiceScreen';
import { PrivacyPolicyScreen } from './screens/PrivacyPolicyScreen';
import { RefundPolicyScreen } from './screens/RefundPolicyScreen';
import { NotFoundScreen } from './screens/NotFoundScreen';
import { UpdatePasswordScreen } from './screens/UpdatePasswordScreen';
import { AboutScreen } from './screens/AboutScreen';
import { Loader2 } from 'lucide-react';
import { Analytics } from '@vercel/analytics/react';

const RETURN_TO_KEY = 'medfield_return_to';

function getRoute(): string {
  return window.location.pathname;
}

function AppContent() {
  const { user, loading: authLoading } = useAuth();
  
  // Background Services
  usePushNotification();
  useRefillReminder();

  // App State
  const [route, setRoute] = useState<string>(getRoute);
  const [history, setHistory] = useState<string[]>([]);
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem('medfield_theme') === 'dark');

  // Reorder data (passed from PrescriptionsScreen to PlaceOrderScreen)
  const [reorderData, setReorderData] = useState<{
    prescriptionId: string | null;
    medicines: { name: string; quantity: number }[];
  } | null>(null);

  // Handle browser / hardware back and forward button
  useEffect(() => {
    const handlePopState = () => {
      setRoute(getRoute());
      if (getRoute() !== '/place-order') setReorderData(null);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const protectedRoutes = ['/place-order', '/prescriptions', '/orders', '/profile', '/addresses', '/settings'];
  const isProtectedRoute = protectedRoutes.some((r) => route === r || route.startsWith(`${r}/`));

  const wasSignedIn = useRef(false);

  // Send guests to login, then bring them back to the page they wanted.
  // Kept in sessionStorage because Google sign-in leaves the site.
  useEffect(() => {
    if (authLoading) return;
    if (!user && isProtectedRoute && wasSignedIn.current) {
      // Just signed out: go home, and don't bring the next person back here
      window.history.replaceState({}, '', '/');
      setRoute('/');
    } else if (!user && isProtectedRoute) {
      sessionStorage.setItem(RETURN_TO_KEY, route);
      window.history.replaceState({}, '', '/login');
      setRoute('/login');
    } else if (user) {
      const returnTo = sessionStorage.getItem(RETURN_TO_KEY);
      sessionStorage.removeItem(RETURN_TO_KEY);
      if ((returnTo && route !== '/update-password') || ['/splash', '/login', '/register', '/otp', '/onboarding'].includes(route)) {
        window.history.replaceState({}, '', returnTo || '/');
        setRoute(returnTo || '/');
      }
    }
    wasSignedIn.current = Boolean(user);
  }, [user, authLoading, route, isProtectedRoute]);

  // Dark Mode side effect
  useEffect(() => {
    localStorage.setItem('medfield_theme', darkMode ? 'dark' : 'light');
    if (darkMode) {
      document.documentElement.classList.add('dark');
      document.documentElement.classList.remove('light');
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
    }
  }, [darkMode]);


  const handleNavigate = (target: string) => {
    // Notifications link to /orders?id=<order>; the order page is /orders/<order>
    const newRoute = target.replace(/^\/orders\?id=/, '/orders/');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (newRoute === 'BACK' || newRoute === '-1' || (typeof newRoute === 'number' && newRoute === -1)) {
      if (window.history.length > 1) {
        window.history.back();
      } else if (history.length > 0) {
        const prev = history[history.length - 1];
        setHistory((curr) => curr.slice(0, -1));
        setRoute(prev || '/');
        window.history.pushState({}, '', prev || '/');
      } else {
        setRoute('/');
        window.history.pushState({}, '', '/');
      }
      return;
    }
    if (newRoute !== route) {
      if (newRoute !== '/place-order') setReorderData(null);
      setHistory((curr) => [...curr, route]);
      window.history.pushState({}, '', newRoute);
      setRoute(newRoute);
      trackPageView(newRoute);
    }
  };

  const handleReorder = (data: { prescriptionId: string | null; medicines: { name: string; quantity: number }[] }) => {
    setReorderData(data);
    handleNavigate('/place-order');
  };

  if ((authLoading && route !== '/splash') || (!user && isProtectedRoute)) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  // ─── Screen Router ───────────────────────────────────────────────────────
  const renderScreen = () => {
    if (route === '/splash') {
      return <SplashScreen onNavigate={handleNavigate} />;
    }
    if (route === '/onboarding') {
      return <OnboardingScreen onComplete={() => handleNavigate('/login')} />;
    }
    if (['/login', '/otp', '/register'].includes(route)) {
      return <AuthScreen onNavigate={handleNavigate} />;
    }
    if (route === '/') {
      return (
        <HomeScreen
          onNavigate={handleNavigate}
        />
      );
    }
    if (route === '/search') {
      return (
        <SearchScreen
          onNavigate={handleNavigate}
        />
      );
    }
    if (route.startsWith('/medicine/')) {
      const id = route.replace('/medicine/', '');
      return (
        <MedicineDetailScreen
          productId={id}
          onNavigate={handleNavigate}
        />
      );
    }
    if (route === '/place-order') {
      return (
        <PlaceOrderScreen
          onNavigate={handleNavigate}
          reorderData={reorderData}
        />
      );
    }
    if (route === '/prescriptions') {
      return (
        <PrescriptionsScreen
          onNavigate={handleNavigate}
          onReorder={handleReorder}
        />
      );
    }
    if (route === '/orders') {
      return <OrdersScreen onNavigate={handleNavigate} onReorder={handleReorder} />;
    }
    if (route.startsWith('/orders/')) {
      const id = route.replace('/orders/', '');
      return <OrderTrackingScreen orderId={id} onNavigate={handleNavigate} />;
    }
    if (route === '/profile') {
      return <ProfileScreen onNavigate={handleNavigate} />;
    }
    if (route === '/profile/edit') {
      return <ProfileEditScreen onNavigate={handleNavigate} />;
    }
    if (route === '/addresses') {
      return <ManageAddressesScreen onNavigate={handleNavigate} />;
    }
    if (route === '/notifications') {
      return <NotificationsScreen onNavigate={handleNavigate} />;
    }
    if (route.startsWith('/order-success/')) {
      const id = route.replace('/order-success/', '');
      return <OrderSuccessScreen orderId={id} onNavigate={handleNavigate} />;
    }
    if (route === '/settings') {
      return (
        <SettingsScreen
          isDarkMode={darkMode}
          onToggleTheme={() => setDarkMode(!darkMode)}
          onNavigate={handleNavigate}
        />
      );
    }
    if (route === '/terms-of-service') {
      return <TermsOfServiceScreen onNavigate={handleNavigate} />;
    }
    if (route === '/privacy-policy') {
      return <PrivacyPolicyScreen onNavigate={handleNavigate} />;
    }
    if (route === '/refund-policy') {
      return <RefundPolicyScreen onNavigate={handleNavigate} />;
    }
    if (route === '/update-password') {
      return <UpdatePasswordScreen onNavigate={handleNavigate} />;
    }
    if (route === '/about') {
      return <AboutScreen onNavigate={handleNavigate} />;
    }

    // 404 Fallback
    return <NotFoundScreen onNavigate={handleNavigate} />;
  };

  const isStandaloneScreen = ['/splash', '/onboarding', '/login', '/otp', '/register', '/update-password'].includes(route);

  return (
    <div className="min-h-screen bg-surface dark:bg-zinc-950 text-on-surface dark:text-zinc-100 flex flex-col font-sans transition-colors duration-200">
      {!isStandaloneScreen && (
        <>
          <DesktopSidebar
            currentRoute={route}
            onNavigate={handleNavigate}
          />
          <Navbar
            darkMode={darkMode}
            onToggleDarkMode={() => setDarkMode(!darkMode)}
            onNavigate={handleNavigate}
            currentRoute={route}
          />
        </>
      )}

      <div className={`flex-1 ${!isStandaloneScreen ? 'lg:pl-72' : ''}`}>
        {renderScreen()}
      </div>

      {!isStandaloneScreen && (
        <BottomNav
          currentRoute={route}
          onNavigate={handleNavigate}
        />
      )}



      <InstallAppPopup />
      <GoogleAuthOnboardingModal />
      <CookieConsent />
    </div>
  );
}

export default function App() {
  return (
    <HelmetProvider>
      <AuthProvider>
        <AppContent />
        <Analytics />
      </AuthProvider>
    </HelmetProvider>
  );
}
