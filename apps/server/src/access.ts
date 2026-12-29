import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';

export async function readOrCreateKey(file: string): Promise<string> {
  const known = await readFile(file, 'utf8').catch(() => '');
  if (known.trim()) return known.trim();
  const key = randomBytes(24).toString('base64url');
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, key, { mode: 0o600 });
  return key;
}

const COOKIE = 'rtt';
const digest = (text: string) => createHash('sha256').update(text).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

function cookieOf(request: FastifyRequest): string {
  const cookies = request.headers.cookie?.split(/;\s*/) ?? [];
  return cookies.find((item) => item.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? '';
}

/**
 * Any site open in the browser can send requests to localhost. So: only known host names
 * (against DNS rebinding), a key on every API call, and an Origin check on changes.
 */
export function protect(app: FastifyInstance, key: string, hosts: readonly string[]): void {
  // The cookie is not the key itself: whoever reads the cookie cannot set up an extension.
  const cookie = createHash('sha256').update(`cookie:${key}`).digest('base64url');

  app.addHook('onRequest', async (request, reply) => {
    if (!hosts.includes(request.hostname)) return reply.code(421).send({ error: 'Unknown host' });
    if (!request.url.startsWith('/api/')) return;

    const [scheme, token = ''] = (request.headers.authorization ?? '').split(' ');
    if (scheme === 'Bearer' && same(token, key)) return;

    if (!same(cookieOf(request), cookie)) {
      return reply.code(401).send({ error: 'An access key is needed' });
    }
    const { origin } = request.headers;
    const reading = request.method === 'GET' || request.method === 'HEAD';
    if (!reading && origin !== `${request.protocol}://${request.host}`) {
      return reply.code(403).send({ error: 'Changes from other sites are not accepted' });
    }
  });

  app.get<{ Querystring: { key?: string } }>('/login', async (request, reply) => {
    if (!same(request.query.key ?? '', key)) return reply.redirect('/?login=failed');
    // Lax, because the extension opens the page of a new recording from another origin.
    reply.header(
      'Set-Cookie',
      `${COOKIE}=${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`,
    );
    return reply.redirect('/');
  });
}
