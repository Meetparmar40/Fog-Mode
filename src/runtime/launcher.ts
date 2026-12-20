import { execFileSync } from 'node:child_process'
import { defaultProvider } from '@aws-sdk/credential-provider-node'
import { Sha256Node } from '@smithy/core/checksum'
import { HttpRequest } from '@smithy/core/protocols'
import { SignatureV4 } from '@smithy/signature-v4'
import { passengerServer, type OperationRequest } from './passenger.ts'

const region = 'us-east-1'
const stack = 'fog-mode-sandbox'
function aws(...args: string[]) {
  return execFileSync('aws', [...args, '--region', region, '--no-cli-pager'], { maxBuffer: 4 * 1024 * 1024 })
}
function output(name: string, key: string) {
  return aws('cloudformation', 'describe-stacks', '--stack-name', name, '--query',
    "Stacks[0].Outputs[?OutputKey=='" + key + "'].OutputValue | [0]", '--output', 'text').toString().trim()
}
const endpoint = output(stack, 'ApiUrl')
const bucket = output(stack + '-artifacts', 'Bucket')
if (!/^https:\/\/[a-z0-9]+\.execute-api\.us-east-1\.amazonaws\.com$/.test(endpoint) ||
    !/^fog-mode-sandbox-artifacts-assets-[a-z0-9]+$/.test(bucket)) throw Error('Unexpected sandbox outputs')
const html = aws('s3', 'cp', 's3://' + bucket + '/passenger/index.html', '-', '--only-show-errors')
const hostname = new URL(endpoint).hostname
const signer = new SignatureV4({
  service: 'execute-api', region, credentials: defaultProvider(), sha256: Sha256Node,
})

async function invoke({ method, path, query, body }: OperationRequest) {
  const request = await signer.sign(new HttpRequest({
    method, path, query, hostname, body,
    headers: { host: hostname, ...(body && { 'content-type': 'application/json' }) },
  }))
  const params = new URLSearchParams(query)
  const url = endpoint + path + (params.size ? '?' + params : '')
  return fetch(url, {
    method, headers: request.headers, ...(body && { body }), redirect: 'error', signal: AbortSignal.timeout(12000),
  })
}

const probe = await invoke({ method: 'GET', path: '/v1/stations', query: { q: 'KPJ' } })
if (!probe.ok) throw Error('Sandbox API returned HTTP ' + probe.status + '. Check your AWS login and permissions.')
await probe.body?.cancel()
passengerServer(html, invoke).listen(5187, '127.0.0.1', () => {
  console.log('Fog Mode · private AWS simulation · http://127.0.0.1:5187/')
})
