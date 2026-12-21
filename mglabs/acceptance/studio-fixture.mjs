import { fromUint8Array } from 'js-base64'
// Temporary trust root used only by isolated tests. No private key leaves this function.
export async function signedFixture() {
  const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
  const signer = fromUint8Array(
    new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))
  )
  const payload = JSON.stringify([
    {
      id: 'price',
      name: 'Price',
      revision: 1,
      manifest: { version: 1, permission: 'inspect.selection', fields: ['width'] }
    }
  ])
  const signature = fromUint8Array(
    new Uint8Array(
      await crypto.subtle.sign('Ed25519', keys.privateKey, new TextEncoder().encode(payload))
    )
  )
  const env = {
    VITE_MGLABS_WIDGET_SIGNER: signer,
    VITE_MGLABS_WIDGET_CATALOG: JSON.stringify({ payload, signature }),
    VITE_MGLABS_SITE_ORIGIN: 'https://launch.studio.test',
    VITE_MGLABS_INPAINT_ORIGIN: 'http://127.0.0.1:17865'
  }
  return env
}
