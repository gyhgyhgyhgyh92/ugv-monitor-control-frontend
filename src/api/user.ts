// 为本工程编写的接口/权限辅助模块（配合迁移模块使用）
import request from './request'

export function getUserList(): Promise<any> {
  return request({ url: '/api/system/users', method: 'get' })
}

export function updateUserRole(userId: string | number, role: string): Promise<any> {
  return request({
    url: `/api/system/users/${userId}/role`,
    method: 'put',
    data: { role }
  })
}
