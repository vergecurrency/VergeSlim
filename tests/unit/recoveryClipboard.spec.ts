import { createRecoveryCopier } from '@/utils/recoveryClipboard'

test.each([false, true])('expiry respects replacement clipboard text: %s', async replaced => {
  jest.useFakeTimers()
  try {
    const clipboard = {
      writeText: jest.fn().mockResolvedValue(undefined),
      readText: jest.fn().mockResolvedValue(replaced ? 'new copy' : 'fixture words'),
      clear: jest.fn()
    }
    const copy = createRecoveryCopier(clipboard)
    await copy('fixture words')
    jest.advanceTimersByTime(20000)
    await copy('fixture words')
    jest.advanceTimersByTime(29999)
    expect(clipboard.readText).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    await new Promise(resolve => jest.requireActual('timers').setImmediate(resolve))
    expect(clipboard.clear).toHaveBeenCalledTimes(replaced ? 0 : 1)
  } finally { jest.useRealTimers() }
})
