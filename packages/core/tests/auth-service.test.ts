import { describe, expect, it } from 'vitest'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import { AuthService } from '../src/auth/auth-service'
import { CoreRpcError } from '../src/jsonrpc/errors'

describe('AuthService', () => {
  const token = 'a'.repeat(32)

  it('starts unauthenticated and accepts the correct token', () => {
    const auth = new AuthService({ token })

    expect(auth.getStatus()).toEqual({
      authenticated: false,
      session_id: null,
      expires_at: null
    })
    expect(() => auth.assertAuthenticated()).toThrow(CoreRpcError)

    const result = auth.authenticate(token)
    expect(result.authenticated).toBe(true)
    expect(result.session_id).toMatch(/^[a-f0-9]{32}$/)
    expect(result.expires_at).toBeNull()
    expect(auth.isAuthenticated()).toBe(true)
    expect(() => auth.assertAuthenticated()).not.toThrow()
  })

  it('rejects an invalid token with unauthorized', () => {
    const auth = new AuthService({ token })

    try {
      auth.authenticate('b'.repeat(32))
      throw new Error('expected authenticate to throw')
    } catch (error) {
      expect(error).toBeInstanceOf(CoreRpcError)
      expect((error as CoreRpcError).code).toBe(RPC_ERROR_CODES.unauthorized)
    }

    expect(auth.isAuthenticated()).toBe(false)
  })

  it('rejects empty tokens', () => {
    const auth = new AuthService({ token })
    expect(() => auth.authenticate('')).toThrow(CoreRpcError)
  })

  it('expires the session after the configured TTL', async () => {
    const auth = new AuthService({ token, sessionTtlMs: 20 })
    const result = auth.authenticate(token)

    expect(result.expires_at).not.toBeNull()
    expect(auth.isAuthenticated()).toBe(true)

    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(auth.isAuthenticated()).toBe(false)
    expect(auth.getStatus()).toEqual({
      authenticated: false,
      session_id: null,
      expires_at: null
    })
    expect(() => auth.assertAuthenticated()).toThrow(CoreRpcError)
  })

  it('clears the session on logout and stays idempotent', () => {
    const auth = new AuthService({ token })
    auth.authenticate(token)

    expect(auth.logout()).toEqual({
      authenticated: false,
      session_id: null,
      expires_at: null
    })
    expect(auth.logout().authenticated).toBe(false)
    expect(auth.isAuthenticated()).toBe(false)
    expect(() => auth.assertAuthenticated()).toThrow(CoreRpcError)
  })

  it('reports the auth lifecycle through the log callback', () => {
    const entries: Array<{ level: string; message: string }> = []
    const auth = new AuthService({
      token,
      onLog: (level, message) => {
        entries.push({ level, message })
      }
    })

    auth.authenticate(token)
    expect(() => auth.authenticate('b'.repeat(32))).toThrow(CoreRpcError)
    auth.logout()

    expect(entries.map((entry) => entry.message)).toEqual([
      'Core session authenticated',
      'Core authentication failed',
      'Core session logged out'
    ])
  })
})
