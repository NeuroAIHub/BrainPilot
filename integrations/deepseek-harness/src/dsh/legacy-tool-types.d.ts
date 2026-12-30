// Pre-0.4 adapter consumers imported this public type from dsh-tools.
// 0.4 uses the same type from dsh-util-values. No runtime shim.
import type { JsonValue as DshJsonValue } from '@deepseek-ai/dsh-util-values'
import type {} from '@deepseek-ai/dsh-tools'
declare module '@deepseek-ai/dsh-tools' {
  export type JsonValue = DshJsonValue
}
