import { useEffect, useState } from 'react';
import { getSettings, saveSettings, type Settings } from './api';

export function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    void getSettings().then(setSettings);
  }, []);

  if (!settings) return <p role="status">Loading settings…</p>;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    await saveSettings(settings!);
    setMessage('Settings saved');
  }

  return (
    <form className="card" onSubmit={submit}>
      <h1>Settings</h1>
      <label>
        Company name
        <input
          value={settings.companyName}
          onChange={(event) => setSettings({ ...settings, companyName: event.target.value })}
        />
      </label>
      <label className="inline">
        <input
          type="checkbox"
          checked={settings.notifications}
          onChange={(event) => setSettings({ ...settings, notifications: event.target.checked })}
        />
        Email notifications
      </label>
      <button className="primary">Save settings</button>
      <p role="status">{message}</p>
    </form>
  );
}
