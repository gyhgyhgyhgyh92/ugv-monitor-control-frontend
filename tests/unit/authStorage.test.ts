// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { getToken, setToken, removeToken } from '../../src/utils/auth'

describe('记住登录 Token 双存储介质（BUG-001）', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })

  it('勾选记住登录写 localStorage 并清理 sessionStorage', () => {
    sessionStorage.setItem('Admin-Token', 'stale_session')
    setToken('local_tok', true)
    expect(localStorage.getItem('Admin-Token')).toBe('local_tok')
    expect(sessionStorage.getItem('Admin-Token')).toBeNull()
    expect(getToken()).toBe('local_tok')
  })

  it('取消勾选记住登录写 sessionStorage 并清理 localStorage，getToken 仍可读到', () => {
    localStorage.setItem('Admin-Token', 'stale_local')
    setToken('session_tok', false)
    expect(localStorage.getItem('Admin-Token')).toBeNull()
    expect(sessionStorage.getItem('Admin-Token')).toBe('session_tok')
    expect(getToken()).toBe('session_tok')
  })

  it('removeToken 同时清理两种存储；localStorage 有值时优先返回 localStorage', () => {
    localStorage.setItem('Admin-Token', 'l1')
    sessionStorage.setItem('Admin-Token', 's1')
    expect(getToken()).toBe('l1')
    removeToken()
    expect(localStorage.getItem('Admin-Token')).toBeNull()
    expect(sessionStorage.getItem('Admin-Token')).toBeNull()
    expect(getToken()).toBe('')
  })

  it('setToken 默认参数保持向后兼容（未传 remember 时写 localStorage）', () => {
    setToken('default_tok')
    expect(localStorage.getItem('Admin-Token')).toBe('default_tok')
    expect(getToken()).toBe('default_tok')
  })
})
