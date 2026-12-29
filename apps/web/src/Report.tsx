import { assertionTitle, observedValue } from '@rtt/core';
import { useState } from 'react';
import { api, DEMO, type RecordingDetails, type Run } from './api.ts';
import { explain, SHORTENING, stageName, summary, verdictName } from './words.ts';

interface Props {
  recording: RecordingDetails;
  act: (action: () => Promise<unknown>) => void;
}

function Permission({ recording, act }: Props) {
  const [extra, setExtra] = useState('');
  const { origin } = recording;
  return (
    <form
      className="card"
      onSubmit={(event) => {
        event.preventDefault();
        act(() => api.allowSite(origin, extra.split(/[\s,]+/).filter(Boolean)));
      }}
    >
      <h2>Run tests against {new URL(origin).host}?</h2>
      <p>
        Every recorded action will be repeated up to a few dozen times: created records will be
        created again, sent messages will be sent again. Allow it only for a test environment.
      </p>
      <label>
        Other addresses the site needs, such as its API
        <input
          value={extra}
          onChange={(event) => setExtra(event.target.value)}
          placeholder="http://localhost:4101"
        />
      </label>
      <button className="main">Allow and run</button>
    </form>
  );
}

function Verdict({ recording, act }: Props) {
  const [address, setAddress] = useState(recording.fixedUrl ?? '');
  const { id, judgement, confirmed, shortening, advisorError, plan, status, error } = recording;
  const { text, tone } = summary(recording);
  const busy = status === 'queued' || status === 'running';
  const url = address.trim() || null;
  const lastCheck = recording.runs.findLast((run) => run.stage === 'confirm');
  return (
    <section className="card" aria-live="polite">
      <span className={`badge ${tone}`}>{text}</span>
      {error && <p className="error">{error}</p>}
      {!busy && judgement && !error && (
        <>
          <p>{explain(judgement)}</p>
          {judgement.verdict === 'reproduced' && (
            <p>
              {assertionTitle(plan.assertion)}, but it was “{observedValue(plan.assertion)}”.
            </p>
          )}
          {judgement.detail && <pre className="detail">{judgement.detail}</pre>}
          {confirmed && <p>The same test passes on the fixed version.</p>}
          {!confirmed && lastCheck?.judgement.verdict === 'reproduced' && (
            <p>The last check still found the bug.</p>
          )}
          {shortening && SHORTENING[shortening] && <p>{SHORTENING[shortening]}</p>}
          {advisorError && (
            <p className="muted">The language model did not help: {advisorError}.</p>
          )}
        </>
      )}
      {!DEMO && !busy && status !== 'waiting' && (
        <div className="stack">
          <label>
            Address of a version without the bug, if there is one
            <input
              type="url"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder={recording.origin}
            />
          </label>
          <div className="actions">
            {judgement?.verdict === 'reproduced' && (
              <button className="main" onClick={() => act(() => api.verify(id, url))}>
                Is it fixed?
              </button>
            )}
            <button onClick={() => act(() => api.process(id, url))}>Build the test again</button>
          </div>
        </div>
      )}
    </section>
  );
}

function Code({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <section>
      <div className="heading">
        <h2>Test</h2>
        <button
          onClick={() => {
            void navigator.clipboard.writeText(code).then(() => setCopied(true));
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="code" tabIndex={0}>
        {code}
      </pre>
    </section>
  );
}

function RunRow({ run }: { run: Run }) {
  const failed = run.result.steps.find((step) => !step.passed);
  const step = failed && run.plan.steps.find((item) => item.id === failed.id);
  return (
    <tr>
      <td>
        {stageName(run.stage)}
        {run.fixedVersion && ' (fixed version)'}
      </td>
      <td>
        {verdictName(run.judgement)}
        {step && <div className="muted">at “{step.title}”</div>}
      </td>
      <td className="number">{run.plan.steps.length}</td>
      <td className="number">{(run.durationMs / 1000).toFixed(1)} s</td>
      <td>
        {!DEMO && run.hasFiles && (
          <a href={`/api/runs/${run.id}/trace.zip`} download={`trace-${run.id}.zip`}>
            Trace
          </a>
        )}
      </td>
    </tr>
  );
}

function Runs({ runs }: { runs: Run[] }) {
  if (runs.length === 0) return null;
  return (
    <details className="runs">
      <summary>All runs: {runs.length}</summary>
      <table>
        <thead>
          <tr>
            <th>Why</th>
            <th>Result</th>
            <th className="number">Steps</th>
            <th className="number">Time</th>
            <th>File</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <RunRow key={run.id} run={run} />
          ))}
        </tbody>
      </table>
      {!DEMO && (
        <p className="muted">
          A trace shows every step with screenshots. Open it at trace.playwright.dev or with “npx
          playwright show-trace”. It holds everything that was on the page.
        </p>
      )}
    </details>
  );
}

export function Report(props: Props) {
  const { recording } = props;
  return (
    <div className="stack">
      {recording.status === 'waiting' ? <Permission {...props} /> : <Verdict {...props} />}
      <Code code={recording.code} />
      <Runs runs={recording.runs} />
    </div>
  );
}
