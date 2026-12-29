import { ListPage } from './ListPage.tsx';
import { RecordingPage } from './RecordingPage.tsx';

export function App() {
  const [, section, id] = location.pathname.split('/');
  return (
    <>
      <header className="topbar">
        <a href="/">Replay to Test</a>
      </header>
      <main>{section === 'recordings' && id ? <RecordingPage id={id} /> : <ListPage />}</main>
    </>
  );
}

export function Login() {
  return (
    <form className="card narrow" action="/login">
      <h1>Access key</h1>
      {location.search.includes('login=failed') && (
        <p className="error" role="alert">
          This key does not fit.
        </p>
      )}
      <label>
        The server prints it when it starts
        <input name="key" type="password" required autoComplete="off" />
      </label>
      <button className="main">Open</button>
    </form>
  );
}
