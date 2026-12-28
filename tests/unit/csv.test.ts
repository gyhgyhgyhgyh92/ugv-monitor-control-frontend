/**
 * Source: https://github.com/yezhoufan2005/NavFleet (755c2ec4719a16aedf5417812fb388c76ac7326a) — packages/shared/test/csv.test.ts
 * License: MIT
 * Notice: 保留原作者版权与许可声明；本文件基于上游源码修改适配。
 * Copyright (c) 2026 yezhoufan (MIT)
 */

import { describe, it, expect } from 'vitest';
import { csvField, toCsvText } from '../../src/utils/csv';

describe('csvField（源自 NavFleet）', () => {
  it('源自 NavFleet: quotes cells holding a quote, comma or line break', () => {
    expect(csvField('a"b')).toBe('"a""b"');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField(3)).toBe('3');
  });

  it('源自 NavFleet: neutralises text a spreadsheet would run as a formula, but leaves numbers alone', () => {
    expect(csvField('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvField('+cmd')).toBe("'+cmd");
    expect(csvField('@sum')).toBe("'@sum");
    expect(csvField(-3.5)).toBe('-3.5');
    expect(csvField('A01 巡检车')).toBe('A01 巡检车');
  });

  it('中文与逗号混合字段正确包裹双引号并保留中文', () => {
    expect(csvField('前左雷达,角度')).toBe('"前左雷达,角度"');
    expect(csvField('前,后"仰"')).toBe('"前,后""仰"""');
  });

  it('首字符为 =、+、-、@ 的字符串统一前缀单引号防公式注入', () => {
    expect(csvField('=1+1')).toBe("'=1+1");
    expect(csvField('+SUM(A1:A9)')).toBe("'+SUM(A1:A9)");
    expect(csvField('-2+3')).toBe("'-2+3");
    expect(csvField('@cmd')).toBe("'@cmd");
    // 数字类型即使为负也不应被当作公式注入
    expect(csvField(-10)).toBe('-10');
  });
});

describe('toCsvText', () => {
  it('表头经过 csvField 转义且行之间以换行连接、空值写为空串', () => {
    const csv = toCsvText(
      ['设备,名称', '电量(%)'],
      [
        ['A01 巡检车', 88],
        ['=1+1', null],
        ['B02', undefined],
      ],
    );
    expect(csv).toBe(
      '"设备,名称",电量(%)\r\nA01 巡检车,88\r\n\'=1+1,\r\nB02,',
    );
  });

  it('仅表头或表头含公式注入字符时也正确转义', () => {
    expect(toCsvText(['=表头', '正常'], [])).toBe("'=表头,正常");
  });
});
