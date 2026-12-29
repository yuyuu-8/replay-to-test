import { useEffect, useState } from 'react';
import { api, ApiError, type RecordingItem } from './api.ts';
import { Login } from './App.tsx';
import { clock, summary } from './words.ts';

export function ListPage() {
  const [items, setItems] = useState<RecordingItem[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    api.list().then(setItems, setError);
  }, []);

  if (error?.status === 401) return <Login />;
  if (error) return <p className="error">{error.message}</p>;
  if (!items) return <p className="muted">Loading…</p>;
  if (items.length === 0) {
    return (
      <div className="card narrow">
        <h1>No recordings yet</h1>
        <p>
          Open the site with the bug, click the Replay to Test icon in Chrome and start recording.
          The recording will appear here.
        </p>
      </div>
    );
  }
  return (
    <>
      <h1>Recordings</h1>
      <ul className="list">
        {items.map((item) => {
          const { text, tone } = summary(item);
          return (
            <li key={item.id}>
              <a href={`/recordings/${item.id}`}>
                <span className="title">{item.title}</span>
                <span className={`badge ${tone}`}>{text}</span>
                <span className="muted">
                  {new URL(item.origin).host} · {clock(item.durationMs)} ·{' '}
                  {new Date(item.createdAt).toLocaleString()}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </>
  );
}
