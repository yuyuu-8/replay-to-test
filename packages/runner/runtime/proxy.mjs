// The only way out of the test's network. It knows a short list of `host:port` pairs and where
// each of them really is: "localhost:4310" for the browser is the developer's machine for us.
import { createServer, request } from 'node:http';
import { connect } from 'node:net';

const routes = new Map(Object.entries(JSON.parse(process.env.RTT_ROUTES)));

function route(host, port) {
  const target = routes.get(`${host.replace(/^\[|\]$/g, '')}:${port}`.toLowerCase());
  if (!target) console.log(`blocked ${host}:${port}`);
  return (
    target && {
      host: target.slice(0, target.lastIndexOf(':')),
      port: Number(target.slice(target.lastIndexOf(':') + 1)),
    }
  );
}

const server = createServer((incoming, outgoing) => {
  let url;
  try {
    url = new URL(incoming.url);
  } catch {
    outgoing.writeHead(400).end();
    return;
  }
  const target = url.protocol === 'http:' && route(url.hostname, url.port || 80);
  if (!target) {
    outgoing.writeHead(403, { 'x-rtt-proxy': 'blocked' }).end('Not allowed for this test');
    return;
  }
  const headers = { ...incoming.headers };
  delete headers['proxy-connection'];
  const upstream = request(
    { ...target, method: incoming.method, path: url.pathname + url.search, headers },
    (response) => {
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    },
  );
  upstream.on('error', () =>
    outgoing.headersSent
      ? outgoing.destroy()
      : outgoing.writeHead(502, { 'x-rtt-proxy': 'unreachable' }).end(),
  );
  outgoing.on('close', () => upstream.destroy());
  incoming.pipe(upstream);
});

server.on('connect', (incoming, client, head) => {
  const [, host, port] = /^(.+):(\d+)$/.exec(incoming.url) ?? [];
  const target = host && route(host, port);
  if (!target) {
    client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return;
  }
  const upstream = connect(target, () => {
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    upstream.write(head);
    upstream.pipe(client).pipe(upstream);
  });
  upstream.on('error', () => client.destroy());
  client.on('error', () => upstream.destroy());
  client.on('close', () => upstream.destroy());
});

server.listen(3128, () => console.log('ready'));
