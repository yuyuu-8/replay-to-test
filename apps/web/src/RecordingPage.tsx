import type { eventWithTime } from '@rrweb/types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, DEMO, type RecordingDetails } from './api.ts';
import { Login } from './App.tsx';
import { Player, type Mark } from './Player.tsx';
import { Report } from './Report.tsx';
import { clock } from './words.ts';

export function RecordingPage({ id }: { id: string }) {
  const [recording, setRecording] = useState<RecordingDetails | null>(null);
  const [events, setEvents] = useState<eventWithTime[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [time, setTime] = useState(0);
  const [jump, setJump] = useState<{ atMs: number } | null>(null);
  const [comment, setComment] = useState('');

  const load = useCallback(() => api.get(id).then(setRecording, setError), [id]);

  useEffect(() => {
    void load();
    api.events(id).then(setEvents, setError);
    if (DEMO) return;
    const stream = new EventSource(`/api/recordings/${id}/changes`);
    stream.onmessage = () => void load();
    // After a lost connection something may have changed unnoticed.
    stream.onopen = () => void load();
    return () => stream.close();
  }, [id, load]);

  const marks = useMemo((): Mark[] => {
    if (!recording || !events) return [];
    const { journal, comments, plan } = recording;
    // Steps count from the start of the recording, the replay from its first event.
    const shift = (journal.startedAt ?? events[0]!.timestamp) - events[0]!.timestamp;
    const kept = new Set(plan.steps.map((step) => step.id));
    return [
      ...journal.steps
        .filter((step) => kept.has(step.id))
        .map((step) => ({
          id: step.id,
          atMs: step.at + shift,
          label: plan.steps.find((item) => item.id === step.id)!.title,
          kind: 'step' as const,
        })),
      {
        id: 'problem',
        atMs: journal.assertedAt + shift,
        label: 'The problem',
        kind: 'problem' as const,
      },
      ...comments.map((item) => ({
        id: item.id,
        atMs: item.atMs,
        label: item.body,
        kind: 'comment' as const,
      })),
    ];
  }, [recording, events]);

  if (error instanceof ApiError && error.status === 401) return <Login />;
  if (error && !recording) return <p className="error">{error.message}</p>;
  if (!recording) return <p className="muted">Loading…</p>;

  const act = (action: () => Promise<unknown>) => {
    setError(null);
    action().then(load, setError);
  };
  const steps = marks.filter((mark) => mark.kind !== 'comment');

  return (
    <>
      <div className="heading">
        <h1>{recording.title}</h1>
        {!DEMO && (
          <button
            onClick={() => {
              if (!confirm('Delete the recording, its test and all runs?')) return;
              api.delete(id).then(() => location.assign('/'), setError);
            }}
          >
            Delete
          </button>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error.message}
        </p>
      )}
      <div className="columns">
        <div className="stack">
          {events && <Player events={events} marks={marks} jump={jump} onTime={setTime} />}
          <section>
            <h2>Steps</h2>
            <ol className="steps">
              {steps.map((mark) => (
                <li key={mark.id} className={mark.kind}>
                  <button className="link" onClick={() => setJump({ atMs: mark.atMs })}>
                    {mark.label}
                  </button>
                  <span className="muted">{clock(mark.atMs)}</span>
                </li>
              ))}
            </ol>
          </section>
          <section>
            <h2>Comments</h2>
            <ul className="comments">
              {recording.comments.map((item) => (
                <li key={item.id}>
                  <button className="link" onClick={() => setJump({ atMs: item.atMs })}>
                    {clock(item.atMs)}
                  </button>
                  <span>{item.body}</span>
                  {!DEMO && (
                    <button
                      className="link"
                      aria-label={`Delete comment “${item.body}”`}
                      onClick={() => act(() => api.deleteComment(id, item.id))}
                    >
                      Delete
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {!DEMO && (
              <form
                className="actions"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!comment.trim()) return;
                  act(() => api.comment(id, Math.round(time), comment));
                  setComment('');
                }}
              >
                <input
                  aria-label={`Comment at ${clock(time)}`}
                  placeholder={`Comment at ${clock(time)}`}
                  value={comment}
                  maxLength={2000}
                  onChange={(event) => setComment(event.target.value)}
                />
                <button>Add</button>
              </form>
            )}
          </section>
        </div>
        <Report key={recording.fixedUrl} recording={recording} act={act} />
      </div>
    </>
  );
}
