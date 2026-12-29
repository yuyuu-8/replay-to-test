import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { exec } from './exec.ts';
import { readJob, writeJob } from './job.ts';
import type { Executor } from './types.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SECCOMP = fileURLToPath(new URL('../runtime/seccomp.json', import.meta.url));
const LABEL = 'rtt.session';
const OWNER = 'rtt.owner';
const LOCAL = new Set(['localhost', '127.0.0.1', '::1']);

export const RUNNER_IMAGE = 'rtt-runner:1.66.1';

export class DockerError extends Error {}

async function docker(...args: string[]): Promise<string> {
  const { code, output } = await exec('docker', args, { timeoutMs: 60_000 });
  if (code !== 0) throw new DockerError(output.trim() || `docker ${args[0]} failed`);
  return output.trim();
}

export async function buildRunnerImage(): Promise<void> {
  const { code, output } = await exec('docker', ['build', '-t', RUNNER_IMAGE, ROOT], {
    timeoutMs: 15 * 60_000,
  });
  if (code !== 0) throw new DockerError(output);
}

/** `http://localhost:4310` -> `localhost:4310`, reached through the machine that runs Docker. */
export function routesFor(origins: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    origins.map((origin) => {
      const { hostname, port, protocol } = new URL(origin);
      const host = hostname.replace(/^\[|\]$/g, '');
      const number = port || (protocol === 'https:' ? '443' : '80');
      return [`${host}:${number}`, `${LOCAL.has(host) ? 'host.docker.internal' : host}:${number}`];
    }),
  );
}

const LIMITS = [
  '--init',
  '--pull=never',
  '--read-only',
  '--cap-drop=ALL',
  '--security-opt=no-new-privileges',
];

export interface DockerSession {
  run: Executor;
  /** Addresses the test tried to reach and was not allowed to. */
  blocked: () => Promise<string[]>;
  close: () => Promise<void>;
}

/**
 * A closed network and its gatekeeper. All runs of one recording share them:
 * making the step list shorter takes dozens of runs.
 */
export async function openDockerSession(allowedOrigins: readonly string[]): Promise<DockerSession> {
  const id = `rtt-${randomBytes(6).toString('hex')}`;
  const proxy = `${id}-proxy`;
  const label = `--label=${LABEL}=${id}`;
  const owner = `--label=${OWNER}=${process.pid}`;
  const routes = JSON.stringify(routesFor(allowedOrigins));

  const close = async () => {
    const names = await docker('ps', '-aq', `--filter=label=${LABEL}=${id}`);
    if (names) await docker('rm', '-f', ...names.split('\n'));
    await exec('docker', ['network', 'rm', id]);
  };

  try {
    // Without `isolated` the machine itself stays reachable at the network's gateway address.
    const isolated = '--opt=com.docker.network.bridge.gateway_mode_ipv4=isolated';
    await docker('network', 'create', '--internal', isolated, label, owner, id);
    await docker(
      ...['run', '-d', `--name=${proxy}`, label, ...LIMITS],
      ...['--user=1000:1000', '--memory=128m', '--pids-limit=64'],
      ...['--add-host=host.docker.internal:host-gateway', `--env=RTT_ROUTES=${routes}`],
      ...[RUNNER_IMAGE, 'node', 'runtime/proxy.mjs'],
    );
    await docker('network', 'connect', '--alias=proxy', id, proxy);
  } catch (error) {
    await close().catch(() => undefined);
    throw error;
  }

  let counter = 0;
  return {
    async run(job) {
      const name = `${id}-${++counter}`;
      const { input, output } = await writeJob(job, '../runtime/support.ts');
      const user = process.getuid ? `${process.getuid()}:${process.getgid!()}` : '1000:1000';
      const args = [
        ...['run', '--rm', `--name=${name}`, label, ...LIMITS, `--network=${id}`],
        // Chromium's own sandbox calls chroot, and the seccomp profile lets it through only when
        // the container has this capability. A user other than root does not get it.
        '--cap-add=SYS_CHROOT',
        ...[`--user=${user}`, `--security-opt=seccomp=${SECCOMP}`],
        ...['--memory=2g', '--memory-swap=2g', '--cpus=2', '--pids-limit=512', '--shm-size=1g'],
        ...['--tmpfs=/tmp:rw,nosuid,size=512m', '--env=HOME=/tmp'],
        `--mount=type=bind,src=${input},dst=/work/in,readonly`,
        `--mount=type=bind,src=${output},dst=/work/out`,
        ...['--env=RTT_IN=/work/in', '--env=RTT_OUT=/work/out', '--env=RTT_SANDBOX=1'],
        ...[`--env=RTT_BASE_URL=${job.baseUrl}`, '--env=RTT_PROXY=http://proxy:3128'],
        ...(job.quick ? ['--env=RTT_QUICK=1'] : []),
        RUNNER_IMAGE,
      ];
      const run = await exec('docker', args, { timeoutMs: job.timeoutMs ?? 120_000 });
      // Killing the CLI does not stop the container.
      if (run.timedOut) await exec('docker', ['rm', '-f', name]);
      return readJob(job, output, run);
    },
    async blocked() {
      const log = await docker('logs', proxy);
      return [...new Set([...log.matchAll(/^blocked (.+)$/gm)].map(([, host]) => host!))];
    },
    close,
  };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Networks and containers left by processes that crashed. Those of running ones stay. */
export async function removeOrphans(): Promise<void> {
  const format = `{{.Name}} {{.Label "${OWNER}"}}`;
  const list = await docker('network', 'ls', `--filter=label=${LABEL}`, `--format=${format}`);
  for (const line of list.split('\n').filter(Boolean)) {
    const [id, owner] = line.split(' ');
    if (isAlive(Number(owner))) continue;
    const containers = await docker('ps', '-aq', `--filter=label=${LABEL}=${id}`);
    if (containers) await docker('rm', '-f', ...containers.split('\n'));
    await docker('network', 'rm', id!);
  }
}
