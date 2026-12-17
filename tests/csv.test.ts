import { test } from 'node:test'
import assert from 'node:assert/strict'
import { csvCellText, csvQuote } from '../miniprogram/utils/csv'

test('csvCellText 空值、数字与普通文本', () => {
  assert.equal(csvCellText(null), '')
  assert.equal(csvCellText(undefined), '')
  assert.equal(csvCellText(''), '')
  assert.equal(csvCellText(0), '0')
  assert.equal(csvCellText(27.5), '27.5')
  assert.equal(csvCellText(-12.5), '-12.5')
  assert.equal(csvCellText('红烧肉'), '红烧肉')
  assert.equal(csvCellText('备注少辣'), '备注少辣')
})

test('csvCellText 公式前缀文本加单引号', () => {
  assert.equal(csvCellText('=1+1'), "'=1+1")
  assert.equal(csvCellText('+SUM(A1)'), "'+SUM(A1)")
  assert.equal(csvCellText('-cmd|calc'), "'-cmd|calc")
  assert.equal(csvCellText('@SUM(1,2)'), "'@SUM(1,2)")
  assert.equal(csvCellText('\t=1+1'), "'\t=1+1")
  assert.equal(csvCellText('\r=1+1'), "'\r=1+1")
  assert.equal(csvCellText('\t普通'), "'\t普通")
  assert.equal(csvCellText(' =1+1'), "' =1+1")
  assert.equal(csvCellText('\u00a0=1+1'), "'\u00a0=1+1")
  assert.equal(csvCellText('-20%'), '-20%')
  assert.equal(csvCellText('+3.5'), '+3.5')
  assert.equal(csvCellText('-2+3'), "'-2+3")
})

test('csvQuote 转义引号并保留公式前缀防护', () => {
  assert.equal(csvQuote('红烧"肉"'), '"红烧""肉"""')
  assert.equal(csvQuote('=HYPERLINK("http://x")'), '"\'=HYPERLINK(""http://x"")"')
  assert.equal(csvQuote(36.5), '"36.5"')
  assert.equal(csvQuote(-8), '"-8"')
  assert.equal(csvQuote(null), '""')
  assert.equal(csvQuote('多行\n备注'), '"多行\n备注"')
})
