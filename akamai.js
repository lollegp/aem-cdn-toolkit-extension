const encoder = new TextEncoder();
const base64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));

export const credentialFields = ['clientToken', 'accessToken', 'clientSecret'];

export function validateAkamai(config) {
  if (
    !['linked', 'separate'].includes(config?.mode) ||
    !['production', 'staging'].includes(config.network) ||
    typeof config.host !== 'string' ||
    !/^[a-z0-9-]+\.luna\.akamaiapis\.net$/.test(config.host)
  )
    throw new Error(
      'Choose an Akamai mode, network and valid EdgeGrid API hostname.',
    );
  const method = config.method === undefined ? 'invalidate' : config.method;
  if (!['invalidate', 'delete'].includes(method))
    throw new Error('Akamai purge method must be invalidate or delete.');
  const result = {
    method,
    mode: config.mode,
    host: config.host,
    network: config.network,
  };
  for (const field of credentialFields) {
    const value = config[field] ?? '';
    if (typeof value !== 'string' || /[^A-Za-z0-9_+/=.-]/.test(value))
      throw new Error('Invalid EdgeGrid credential.');
    result[field] = value;
  }
  return result;
}

export function akamaiModeForMapping(env, country, scope) {
  return country && (scope === 'page' || country.cpCode)
    ? env.akamai?.mode
    : undefined;
}

export function akamaiTarget(env, page, scope) {
  if (scope === 'all') {
    if (!page.country.cpCode)
      throw new Error('Configure a CP code for this domain.');
    return page.country.cpCode;
  }
  const url = new URL(page.publicUrl);
  url.hash = '';
  url.searchParams.delete(env.cacheParam);
  return url.href;
}

export function akamaiExpectation(config, target) {
  return JSON.stringify([
    config.mode,
    config.host,
    config.network,
    config.method,
    target,
  ]);
}

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return base64(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

export async function signedPurge(
  config,
  target,
  scope,
  timestamp = new Date()
    .toISOString()
    .replaceAll('-', '')
    .replace(/\.\d{3}Z$/, '+0000'),
  nonce = crypto.randomUUID(),
) {
  const path =
    '/ccu/v3/' +
    config.method +
    '/' +
    (scope === 'all' ? 'cpcode' : 'url') +
    '/' +
    config.network;
  const body = JSON.stringify({ objects: [target] });
  const prefix =
    'EG1-HMAC-SHA256 client_token=' +
    config.clientToken +
    ';access_token=' +
    config.accessToken +
    ';timestamp=' +
    timestamp +
    ';nonce=' +
    nonce +
    ';';
  const digest = base64(
    await crypto.subtle.digest(
      'SHA-256',
      encoder.encode(body).subarray(0, 131072),
    ),
  );
  const signature = await hmac(
    await hmac(config.clientSecret, timestamp),
    ['POST', 'https', config.host, path, '', digest, prefix].join('\t'),
  );
  return {
    url: 'https://' + config.host + path,
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/json',
      Authorization: prefix + 'signature=' + signature,
    },
  };
}
