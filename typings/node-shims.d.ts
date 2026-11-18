// 轻量类型垫片：本项目不引入 @types/node，测试只用到 node:test / node:assert。
declare module 'node:test' {
  export function test(name: string, fn: () => void | Promise<void>): void
}

declare module 'node:assert/strict' {
  interface AssertStrict {
    (value: unknown, message?: string): asserts value
    equal(actual: unknown, expected: unknown, message?: string): void
    notEqual(actual: unknown, expected: unknown, message?: string): void
    ok(value: unknown, message?: string): asserts value
    deepEqual(actual: unknown, expected: unknown, message?: string): void
  }
  const assert: AssertStrict
  export default assert
}
