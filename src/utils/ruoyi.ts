// Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/utils/ruoyi.ts | License: GPL-3.0 | 说明: 基于上游源码迁移并适配
/**
 * 参数处理（RuoYi 风格 query 字符串）
 * @param params 参数对象
 */
export function tansParams(params: any): string {
  let result = ''
  for (const propName of Object.keys(params)) {
    const value = params[propName]
    const part = encodeURIComponent(propName) + '='
    if (value !== null && value !== '' && typeof value !== 'undefined') {
      if (typeof value === 'object') {
        for (const key of Object.keys(value)) {
          if (value[key] !== null && value[key] !== '' && typeof value[key] !== 'undefined') {
            const subName = propName + '[' + key + ']'
            const subPart = encodeURIComponent(subName) + '='
            result += subPart + encodeURIComponent(value[key]) + '&'
          }
        }
      } else {
        result += part + encodeURIComponent(value) + '&'
      }
    }
  }
  return result
}

// 验证是否为 blob 格式（非 JSON 响应）
export function blobValidate(data: any): boolean {
  return data.type !== 'application/json'
}
