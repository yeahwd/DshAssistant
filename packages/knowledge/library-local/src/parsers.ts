/** Lossless UTF-8 text adapters; malformed JSON and binary text are rejected. */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { LibraryParser } from '@deepseek-ai/dsh-library/types'

/** Decode a supported text format without reordering lines.
 * @param extension Supported text suffix.
 * @returns Parser preserving source line numbers. */
export function textParser(extension: string): LibraryParser {
  return { extension, parse(bytes) {
    let text: string
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    catch (cause) { throw new RemoteError('library/invalid', 'The file is not valid UTF-8 text', {}, { cause }) }
    if (text.includes('\0')) throw new RemoteError('library/invalid', 'Binary content cannot be indexed as text', {})
    if (extension === '.json') {
      try { JSON.parse(text) }
      catch (cause) { throw new RemoteError('library/invalid', 'The JSON file is incomplete or corrupt', {}, { cause }) }
    }
    return text
  } }
}
