/** Launch the platform's default browser at `url`, best-effort. */

import { spawn } from 'node:child_process';

export function openBrowser(url) {
  const cmd = process.platform === 'darwin'
    ? ['open', url]
    : process.platform === 'win32'
      ? ['cmd', '/c', 'start', '', url]
      : ['xdg-open', url];
  try {
    const child = spawn(cmd[0], cmd.slice(1), { stdio: 'ignore', detached: true });
    child.on('error', () => {}); // no xdg-open in a container is not an error
    child.unref();
    return true;
  } catch {
    return false;
  }
}
