const base = process.env.APP_BASE ?? 'http://127.0.0.1:18080';

const requests = [
  { method: 'POST', path: '/api/items', body: { id: 'demo-1', name: '示例条目' } },
];

async function send(request) {
  const response = await fetch(base + request.path, {
    method: request.method ?? 'POST',
    headers: { 'content-type': 'application/json' },
    body: request.body === undefined ? undefined : JSON.stringify(request.body),
  });
  if (!response.ok) throw new Error(request.path + ' -> HTTP ' + response.status);
  return response.json().catch(() => null);
}

async function main() {
  for (const request of requests) await send(request);
  console.log('seeded ' + base + ' (' + requests.length + ' request(s))');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
