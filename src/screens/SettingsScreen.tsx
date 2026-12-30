import React from 'react';
import { Bell, Palette, Info, Lock, ChevronRight, FileText, Shield, RefreshCw } from 'lucide-react';

interface SettingsScreenProps {
  isDarkMode: boolean;
  onToggleTheme: () => void;
  onNavigate: (route: string) => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({ isDarkMode, onToggleTheme, onNavigate }) => {
  return (
    <main className="min-h-screen pb-28 max-w-2xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
      <h1 className="font-heading text-3xl font-bold text-on-surface dark:text-zinc-100 mb-6">
        Settings
      </h1>

      <div className="space-y-6">
        {/* Notifications Section */}
        <section className="bg-surface-container-lowest dark:bg-zinc-900 border border-surface-variant dark:border-zinc-800 rounded-brand p-5 shadow-sm">
          <div className="flex items-center gap-2 text-on-surface dark:text-zinc-100 font-bold text-base mb-4">
            <Bell className="w-5 h-5 text-primary" />
            <h2>Notifications</h2>
          </div>

          <div className="space-y-5">
            <div className="flex items-center justify-between ">
              <div>
                <h3 className="text-sm font-semibold text-on-surface dark:text-zinc-100">
                  Order Updates
                </h3>
                <p className="text-xs text-on-surface-variant">
                  Essential updates on prescription status.
                </p>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary bg-primary/10 px-2.5 py-1 rounded">
                <Lock className="w-3 h-3" /> Required
              </span>
            </div>

          </div>
        </section>

        {/* Appearance Section */}
        <section className="bg-surface-container-lowest dark:bg-zinc-900 border border-surface-variant dark:border-zinc-800 rounded-brand p-5 shadow-sm">
          <div className="flex items-center gap-2 text-on-surface dark:text-zinc-100 font-bold text-base mb-4">
            <Palette className="w-5 h-5 text-primary" />
            <h2>Appearance</h2>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-on-surface dark:text-zinc-100">
                Dark Theme
              </h3>
              <p className="text-xs text-on-surface-variant">
                Switch between light and dark modes.
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              role="switch"
              aria-checked={isDarkMode}
              aria-label="Dark theme"
              className={`w-12 h-6 rounded-full transition-colors relative p-0.5 ${
                isDarkMode ? 'bg-primary' : 'bg-surface-container-high dark:bg-zinc-700'
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full bg-on-primary transition-transform ${
                  isDarkMode ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </section>

        {/* About & Legal Section */}
        <section className="bg-surface-container-lowest dark:bg-zinc-900 border border-surface-variant dark:border-zinc-800 rounded-brand p-5 shadow-sm">
          <div className="flex items-center gap-2 text-on-surface dark:text-zinc-100 font-bold text-base mb-4">
            <Info className="w-5 h-5 text-primary" />
            <h2>About & Legal</h2>
          </div>

          <div className="space-y-1">
            <button
              onClick={() => onNavigate('/terms-of-service')}
              className="w-full flex items-center justify-between text-left py-3 px-1 rounded-lg hover:bg-surface-container/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <FileText className="w-4 h-4 text-primary" />
                <span className="text-sm font-semibold text-on-surface dark:text-zinc-100">
                  Terms of Service
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-on-surface-variant" />
            </button>

            <button
              onClick={() => onNavigate('/privacy-policy')}
              className="w-full flex items-center justify-between text-left py-3 px-1 rounded-lg hover:bg-surface-container/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <Shield className="w-4 h-4 text-primary" />
                <span className="text-sm font-semibold text-on-surface dark:text-zinc-100">
                  Privacy Policy
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-on-surface-variant" />
            </button>

            <button
              onClick={() => onNavigate('/refund-policy')}
              className="w-full flex items-center justify-between text-left py-3 px-1 rounded-lg hover:bg-surface-container/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <RefreshCw className="w-4 h-4 text-primary" />
                <span className="text-sm font-semibold text-on-surface dark:text-zinc-100">
                  Return, Refund & Cancellation
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-on-surface-variant" />
            </button>
          </div>
        </section>
      </div>
    </main>
  );
};
