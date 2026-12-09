import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const [scenario] = process.argv.slice(2);
const log = join(process.env.FAKE_DIR, 'http.log');

function json(response, status, body, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  response.end(JSON.stringify(body));
}

const server = createServer(async (request, response) => {
  const { method, url: path, headers } = request;
  let body = '';
  request.setEncoding('utf8');
  for await (const chunk of request) body += chunk;
  appendFileSync(log, `${JSON.stringify({ method, path, headers, body })}\n`);

  const base = `http://127.0.0.1:${server.address().port}`;
  switch (`${method} ${path}`) {
    case 'GET /.well-known/oauth-authorization-server':
      if (scenario === 'no-discovery') return response.writeHead(404).end();
      return json(response, 200, { token_endpoint: `${base}${scenario === 'wrong-endpoint' ? '/oauth/token' : '/oauth/mcp/token'}` });
    case 'POST /oauth/mcp/register':
      return json(response, 201, { client_id: 'CLIENT1' });
    case 'POST /oauth/mcp/decision': {
      if (scenario === 'decision-400') {
        return json(response, 400, { error: 'access_denied', error_description: 'Pairing code refused' });
      }
      const { authorization } = JSON.parse(body);
      const redirect = new URL(authorization.redirect_uri);
      redirect.searchParams.set('state', scenario === 'wrong-state' ? 'wrong-state' : authorization.state);
      redirect.searchParams.set('iss', base);
      if (scenario === 'decision-refused') {
        redirect.searchParams.set('error', 'access_denied');
        redirect.searchParams.set('error_description', 'Pairing code refused');
      } else {
        redirect.searchParams.set('code', 'AUTH+CODE/1=');
      }
      return json(response, 200, { redirectTo: redirect.href });
    }
    case 'POST /oauth/mcp/token':
      if (scenario === 'exchange-failed') return response.writeHead(500).end();
      return json(response, 200, { access_token: 'MCPTOKEN1', expires_in: 2_592_000, scope: 'orchestration:read' });
    case 'POST /mcp': {
      if (headers.authorization !== 'Bearer MCPTOKEN1') return response.writeHead(401).end();
      const { method, id } = JSON.parse(body);
      const envelope = { jsonrpc: '2.0', id };
      if (method === 'initialize') {
        if (scenario === 'unauthorized') return response.writeHead(401).end();
        const protocolVersion = scenario === 'incompatible-protocol' ? '2024-11-05' : '2025-06-18';
        const error = scenario === 'malformed-initialize' ? { code: -32603, message: 'Initialization failed' } : undefined;
        return json(response, 200, {
          ...envelope,
          result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } },
          error,
        }, { 'Mcp-Session-Id': 'SESSION1' });
      }
      if (method === 'notifications/initialized') return response.writeHead(202).end();
      if (scenario === 'rpc-error') {
        return json(response, 200, { ...envelope, error: { code: -32601, message: 'Method not found' } });
      }
      if (scenario === 'tool-error') {
        return json(response, 200, { ...envelope, result: { isError: true, content: [{ type: 'text', text: 'Tool failed' }] } });
      }
      if (scenario === 'sse') {
        const result = { content: [{ type: 'text', text: 'No projects' }] };
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        response.end([
          'event: message',
          'data: {"jsonrpc":"2.0","method":"notifications/progress"}',
          '',
          'event: message',
          `data: ${JSON.stringify({ ...envelope, result })}`,
          '',
          '',
        ].join('\r\n'));
        return;
      }
      return json(response, 200, { ...envelope, result: { tools: [{ name: 't3_thread_launch' }] } });
    }
    case 'DELETE /mcp':
      return response.writeHead(204).end();
    default:
      return response.writeHead(404).end();
  }
});

server.listen(0, scenario === 'connect' ? '::' : '127.0.0.1', () => console.log(server.address().port));
