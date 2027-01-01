import { createHash } from 'crypto'

interface TextClipboard {
  writeText(text: string): Promise<void>
  readText(): Promise<string>
  clear(): void
}

const digest = (value: string) => createHash('sha256').update(value).digest('hex')

export function createRecoveryCopier (clipboard: TextClipboard) {
  let generation = 0
  let timer: ReturnType<typeof setTimeout>
  function scheduleExpiry (expected: string) {
    const copy = ++generation
    clearTimeout(timer)
    timer = setTimeout(async () => {
      try {
        const current = await clipboard.readText()
        if (copy === generation && digest(current) === expected) clipboard.clear()
      } catch {
        // Clipboard access may be unavailable by the time the copy expires.
      }
    }, 30000)
  }
  return async (text: string) => {
    await clipboard.writeText(text)
    scheduleExpiry(digest(text))
  }
}
