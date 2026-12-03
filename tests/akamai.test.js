import test from 'node:test';
import assert from 'node:assert/strict';
import { signedPurge, validateAkamai, credentialFields } from '../akamai.js';
import { defaults, validateConfig, exportConfiguration } from '../core.js';
const config = {
  host: 'akab-example.luna.akamaiapis.net',
  network: 'staging',
  method: 'invalidate',
  mode: 'separate',
  clientToken: 'client',
  accessToken: 'access',
  clientSecret: 'secret',
};

test('EdgeGrid signature matches the fixed HMAC-SHA256 fixture', async () => {
  const signed = await signedPurge(
    config,
    123,
    'all',
    '20261203T12:34:56+0000',
    'fixture',
  );
  assert.equal(
    signed.headers.Authorization,
    'EG1-HMAC-SHA256 client_token=client;access_token=access;timestamp=20261203T12:34:56+0000;nonce=fixture;signature=Jipz7BbBuI4ad+07GrTxUD2A1uRNmQLv02fJrWJgxUk=',
  );
});

test('EdgeGrid credentials round trip only in explicit key exports', () => {
  const workspace = defaults();
  workspace.environments[0].akamai = config;
  const saved = validateConfig(workspace);
  assert.deepEqual(saved.environments[0].akamai, config);
  const redacted = validateConfig(exportConfiguration(saved)).environments[0]
    .akamai;
  for (const field of credentialFields) assert.equal(redacted[field], '');
  assert.deepEqual(
    exportConfiguration(saved, true).environments[0].akamai,
    config,
  );
  assert.throws(() =>
    validateAkamai({ ...config, host: 'untrusted.example.invalid' }),
  );
  assert.throws(() => validateAkamai({ ...config, clientToken: 'x;nonce=y' }));
});
