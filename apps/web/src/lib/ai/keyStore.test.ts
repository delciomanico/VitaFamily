import { beforeEach, describe, expect, it } from 'vitest'
import { createKeyStore, memoryStore, type KeyValueStore } from './keyStore'

describe('cofre de chaves (BR-AI-02)', () => {
  let backing: KeyValueStore
  beforeEach(() => {
    backing = memoryStore()
  })

  it('guarda cifrado e recupera; o valor guardado não contém a chave em claro', async () => {
    const store = createKeyStore(backing, globalThis.crypto.subtle)
    await store.save('u1', 'CLAUDE', 'sk-ant-segredo-1234567890')
    expect(await store.has('u1', 'CLAUDE')).toBe(true)
    expect(await store.load('u1', 'CLAUDE')).toBe('sk-ant-segredo-1234567890')
    const sealed = (await backing.get('key:u1:CLAUDE')) as { iv: Uint8Array; data: ArrayBuffer }
    expect(new TextDecoder().decode(sealed.data)).not.toContain('segredo')
    expect(sealed.iv).toHaveLength(12)
  })

  it('a chave-mestra não é exportável', async () => {
    const store = createKeyStore(backing, globalThis.crypto.subtle)
    await store.save('u1', 'OPENAI', 'sk-teste-aaaaaaaa')
    const master = (await backing.get('master')) as CryptoKey
    expect(master.extractable).toBe(false)
    await expect(globalThis.crypto.subtle.exportKey('raw', master)).rejects.toThrow()
  })

  it('fornecedores são independentes e remover apaga', async () => {
    const store = createKeyStore(backing, globalThis.crypto.subtle)
    await store.save('u1', 'CLAUDE', 'a'.repeat(12))
    await store.save('u1', 'OPENAI', 'b'.repeat(12))
    await store.remove('u1', 'CLAUDE')
    expect(await store.load('u1', 'CLAUDE')).toBeNull()
    expect(await store.load('u1', 'OPENAI')).toBe('b'.repeat(12))
    expect(await store.has('u1', 'CLAUDE')).toBe(false)
  })

  it('dados adulterados ou sem chave-mestra ⇒ null (nunca lança nem devolve lixo)', async () => {
    const store = createKeyStore(backing, globalThis.crypto.subtle)
    await store.save('u1', 'CLAUDE', 'c'.repeat(12))
    const sealed = (await backing.get('key:u1:CLAUDE')) as { iv: Uint8Array; data: ArrayBuffer }
    const tampered = new Uint8Array(sealed.data.slice(0))
    tampered[0] = (tampered[0] ?? 0) ^ 0xff
    await backing.set('key:u1:CLAUDE', { iv: sealed.iv, data: tampered.buffer })
    expect(await store.load('u1', 'CLAUDE')).toBeNull()
    await backing.delete('master')
    expect(await store.load('u1', 'CLAUDE')).toBeNull()
  })

  it('cada chave é de quem a pôs: outro utilizador no mesmo aparelho não a usa', async () => {
    const store = createKeyStore(backing, globalThis.crypto.subtle)
    await store.save('u1', 'GEMINI', 'd'.repeat(12))
    expect(await store.load('u2', 'GEMINI')).toBeNull()
    expect(await store.has('u2', 'GEMINI')).toBe(false)
    await store.save('u2', 'GEMINI', 'e'.repeat(12))
    await store.remove('u2', 'GEMINI')
    expect(await store.load('u1', 'GEMINI')).toBe('d'.repeat(12))
  })

  it('chaves antigas sem dono são apagadas e não são usadas', async () => {
    const store = createKeyStore(backing, globalThis.crypto.subtle)
    await backing.set('key:CLAUDE', { iv: new Uint8Array(12), data: new ArrayBuffer(8) })
    expect(await store.load('u1', 'CLAUDE')).toBeNull()
    expect(await backing.get('key:CLAUDE')).toBeUndefined()
  })

  it('sem WebCrypto não guarda (falha explícita) e não é suportado', async () => {
    const store = createKeyStore(backing, null)
    expect(store.supported()).toBe(false)
    await expect(store.save('u1', 'CLAUDE', 'x'.repeat(12))).rejects.toThrow()
  })
})
