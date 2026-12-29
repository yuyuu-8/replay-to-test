import { DealsPage } from './DealsPage';
import { SettingsPage } from './SettingsPage';

// Plain links on purpose: moving between the sections is a full page load,
// which is the hardest case for a recorder that lives inside the page.
export function App() {
  const settings = location.pathname.startsWith('/settings');
  return (
    <>
      <header className="topbar">
        <strong>Mini CRM</strong>
        <nav aria-label="Main">
          <a href="/" aria-current={settings ? undefined : 'page'}>
            Deals
          </a>
          <a href="/settings" aria-current={settings ? 'page' : undefined}>
            Settings
          </a>
        </nav>
      </header>
      <main>{settings ? <SettingsPage /> : <DealsPage />}</main>
    </>
  );
}
