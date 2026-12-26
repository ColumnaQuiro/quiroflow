import { constants, createCipheriv, createDecipheriv, generateKeyPair, privateDecrypt } from 'node:crypto'
import { promisify } from 'node:util'

// How Meta talks to a flow's endpoint: every request carries its own AES key,
// encrypted with the clinic's public key (uploaded by
// whatsappCalendarSetup.ts), and the answer goes back under that same key
// with every bit of the initial vector flipped. As Meta's documentation has
// it, "Implementing your Flow Endpoint".

const TAG_BYTES = 16

export interface FlowEnvelope {
  encrypted_flow_data: string
  encrypted_aes_key: string
  initial_vector: string
}

export interface FlowKey {
  aesKey: Buffer
  iv: Buffer
}

export function isFlowEnvelope(value: unknown): value is FlowEnvelope {
  const v = value as Partial<FlowEnvelope> | null
  return typeof v?.encrypted_flow_data === 'string' && typeof v.encrypted_aes_key === 'string' && typeof v.initial_vector === 'string'
}

/** Throws when it was not encrypted for this key, or was altered on the way. */
export function decryptFlowRequest<T>(envelope: FlowEnvelope, privateKeyPem: string): { request: T; key: FlowKey } {
  const aesKey = privateDecrypt(
    { key: privateKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    Buffer.from(envelope.encrypted_aes_key, 'base64'),
  )
  const iv = Buffer.from(envelope.initial_vector, 'base64')
  const data = Buffer.from(envelope.encrypted_flow_data, 'base64')
  if (aesKey.length !== 16 || data.length <= TAG_BYTES) throw new Error('Not a flow request')
  const decipher = createDecipheriv('aes-128-gcm', aesKey, iv, { authTagLength: TAG_BYTES })
  decipher.setAuthTag(data.subarray(-TAG_BYTES))
  const plain = Buffer.concat([decipher.update(data.subarray(0, -TAG_BYTES)), decipher.final()])
  return { request: JSON.parse(plain.toString('utf8')) as T, key: { aesKey, iv } }
}

/** The answer, as the base64 text Meta expects for a body. */
export function encryptFlowResponse(response: unknown, key: FlowKey): string {
  const iv = Buffer.from(key.iv.map((byte) => byte ^ 0xff))
  const cipher = createCipheriv('aes-128-gcm', key.aesKey, iv, { authTagLength: TAG_BYTES })
  return Buffer.concat([cipher.update(JSON.stringify(response), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64')
}

/** A clinic's own key pair: the public half goes to Meta, the private one stays in account_secrets. */
export async function createFlowKeyPair(): Promise<{ publicKey: string; privateKey: string }> {
  return promisify(generateKeyPair)('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
}
