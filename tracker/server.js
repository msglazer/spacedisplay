// Serves the status to other devices on the home network. Read-only: nothing here changes anything.

import http from 'node:http';
import os from 'node:os';

export class StatusServer {
  constructor(getStatus) {
    this.getStatus = getStatus;
    this.port = null;
    this.problem = null;
  }

  /** Starts, or moves to another port if the setting changed. */
  use(port) {
    if (port === this.port) return;
    this.port = port;
    this.problem = null;
    this.server?.close();
    this.server = http.createServer((request, response) => {
      const found = request.url.split('?')[0] === '/api/status';
      const code = !found ? 404 : request.method !== 'GET' ? 405 : 200;
      const body = code === 200 ? this.getStatus() : { error: found ? 'Only GET works here' : 'Try /api/status' };
      response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(body, null, 2) + '\n');
    });
    this.server.on('error', (error) => {
      this.problem = error.code === 'EADDRINUSE'
        ? `Port ${port} is used by another program, so other devices can't read the status. Change the port in the settings.`
        : `Other devices can't read the status: ${error.message}`;
    });
    this.server.listen(port);
  }

  /** Addresses other devices can use, one per network adapter. */
  addresses() {
    return Object.entries(os.networkInterfaces()).flatMap(([adapter, list]) => list
      .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
      .map((a) => ({ adapter, url: `http://${a.address}:${this.port}/api/status` })));
  }
}
