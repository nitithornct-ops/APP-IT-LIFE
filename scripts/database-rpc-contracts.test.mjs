import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { missingRpcNames, requiredRpcNames, rpcNamesInSource } from './database-rpc-contracts.mjs';

describe('database RPC deployment contract', () => {
  it('finds calls across formatting and ignores comments and unrelated strings', () => {
    assert.deepEqual(rpcNamesInSource(`
      // client.rpc('comment_only')
      const label = "client.rpc('string_only')";
      client.rpc( 'my_work_page', {} );
      client.rpc(\n'report_page_metrics', {});
      client.rpc('my_work_page');
      client.rpc(dynamicName);
    `), ['my_work_page', 'report_page_metrics']);
  });
  it('rejects a reachable database with missing application functions', () => {
    const schema = { paths: { '/roles': { get: {} }, '/rpc/my_profile': { post: {} } } };
    assert.deepEqual(missingRpcNames(schema, ['my_profile', 'my_work_page', 'governance_domain_page', 'report_page_metrics']),
      ['governance_domain_page', 'my_work_page', 'report_page_metrics']);
  });
  it('requires callable operations and rejects malformed schema responses', () => {
    assert.deepEqual(missingRpcNames({ paths: { '/rpc/read_only': { get: {} }, '/rpc/write': { post: {} }, '/rpc/empty': {} } },
      ['read_only', 'write', 'empty']), ['empty']);
    assert.throws(() => missingRpcNames({ success: true }, ['my_profile']), /OpenAPI/);
  });
  it('includes the affected paging and service automation calls from current API source', async () => {
    const names = await requiredRpcNames('apps/api/src');
    for (const name of ['my_work_page', 'governance_domain_page', 'report_page_metrics', 'report_owner_scope_ids',
      'create_problem_atomic', 'claim_service_request_automation', 'finish_service_request_automation', 'retry_service_request_automation']) {
      assert.ok(names.includes(name), `Missing contract for ${name}`);
    }
  });
});
