// The one model interface. Swap the model by swapping the provider; the service never knows which one runs.
import type { AiProvider, AiStatus } from '../../shared/types'

/** What the service hands a provider: a fixed system prompt, the exact input JSON and the output schema. */
export interface ModelRequest {
  system: string
  /** The exact user message: JSON.stringify of the summary input. */
  user: string
  /** The parsed input, so offline providers (the stand-in) can answer from it without re-parsing. */
  input: unknown
  /** JSON schema the answer must follow. */
  schema: Record<string, unknown>
  /** Page images sent before the text (AI vision cross-check). Base64 without a data: prefix. */
  images?: { mediaType: 'image/png' | 'image/jpeg'; data: string }[]
  /** Output budget; defaults to the provider's own. */
  maxTokens?: number
}

export type ModelResponse = { kind: 'ok'; json: unknown; model: string } | { kind: 'failed'; status: AiStatus }

export interface AiModelProvider {
  readonly kind: AiProvider
  /** The model this provider would use (shown in status and saved with each output). */
  readonly model: string
  /** Whether the provider can run, without any network call. */
  status(): Promise<AiStatus>
  generate(req: ModelRequest): Promise<ModelResponse>
}
