import { appendFileSync, readFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';

const [log, scenarioFile, host, key, cert] = process.argv.slice(2);
const { FAKE_TOKEN: token, FAKE_CF_ID: clientId, FAKE_CF_SECRET: clientSecret } = process.env;
const discovery = '/.well-known/oauth-authorization-server';
const resourceMetadata = '/.well-known/oauth-protected-resource/mcp';

const server = key
  ? createHttpsServer({ key: readFileSync(key), cert: readFileSync(cert) }, respond)
  : createHttpServer(respond);

function json(response, status, body, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  response.end(JSON.stringify(body));
}

async function respond(request, response) {
  const { method, url: path, headers } = request;
  let body = '';
  request.setEncoding('utf8');
  for await (const chunk of request) body += chunk;
  appendFileSync(log, `${JSON.stringify({ method, path, headers, body })}\n`);

  const scenario = readFileSync(scenarioFile, 'utf8');
  const base = `${key ? 'https' : 'http'}://${headers.host}`;
  const alternateBase = base.replace('127.0.0.1', 'localhost');
  const redirectTo = `${base}/redirect-target`;
  if (clientId && (headers['cf-access-client-id'] !== clientId || headers['cf-access-client-secret'] !== clientSecret)) {
    return response.writeHead(403).end();
  }

  switch (`${method} ${path}`) {
    case `GET ${discovery}`:
      if (scenario === 'no-discovery') return response.writeHead(404).end();
      return json(response, 200, {
        issuer: scenario === 'wrong-issuer' ? `${base}/other` : base,
        authorization_endpoint: `${base}/oauth/mcp/authorize`,
        registration_endpoint: scenario === 'wrong-registration' ? redirectTo : `${base}/oauth/mcp/register`,
        token_endpoint: `${scenario === 'wrong-endpoint' ? alternateBase : base}/oauth/mcp/token`,
        decision_endpoint: `${base}/oauth/mcp/decision`,
      });
    case `GET ${resourceMetadata}`:
      return json(response, 200, {
        resource: scenario === 'wrong-resource' ? `${base}/other` : `${base}/mcp`,
        authorization_servers: [scenario === 'wrong-resource-issuer' ? `${base}/other` : base],
      });
    case 'POST /oauth/mcp/register':
      if (scenario === 'oauth-redirect') return response.writeHead(307, { Location: redirectTo }).end();
      return json(response, 201, { client_id: 'CLIENT1' });
    case 'POST /oauth/mcp/decision': {
      if (scenario === 'decision-400') {
        return json(response, 400, { error: 'access_denied', error_description: 'Pairing code refused' });
      }
      const { authorization } = JSON.parse(body);
      const redirect = new URL(authorization.redirect_uri);
      redirect.searchParams.set('state', scenario === 'wrong-state' ? 'wrong-state' : authorization.state);
      if (scenario !== 'missing-decision-issuer') {
        redirect.searchParams.set('iss', scenario === 'wrong-decision-issuer' ? `${base}/other` : base);
      }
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
      return json(response, 200, {
        access_token: token,
        token_type: scenario === 'wrong-token-type' ? 'MAC' : 'Bearer',
        expires_in: 2_592_000,
        scope: scenario === 'wrong-token-scope' ? 'orchestration:read orchestration:operate' : 'orchestration:read',
      });
    case 'POST /mcp': {
      if (scenario === 'access-unauthorized') return response.writeHead(401).end();
      if (scenario === 'access-forbidden') return response.writeHead(403).end();
      if (scenario === 'mcp-redirect') return response.writeHead(307, { Location: `${alternateBase}/redirect-target` }).end();
      if (scenario === 'unauthorized' || headers.authorization !== `Bearer ${token}`) {
        return response.writeHead(401, { 'WWW-Authenticate': `Bearer resource_metadata="${base}${resourceMetadata}"` }).end();
      }
      const { method, id } = JSON.parse(body);
      const envelope = { jsonrpc: '2.0', id };
      if (method === 'initialize') {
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
      return json(response, 200, { ...envelope, result: { tools: [{ name: 't3_thread_read' }] } });
    }
    case 'DELETE /mcp':
      return response.writeHead(204).end();
    default:
      return response.writeHead(404).end();
  }
}

server.listen(0, host, () => console.log(server.address().port));
