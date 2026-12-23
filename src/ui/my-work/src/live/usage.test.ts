// Run with `npm test`. The body the viewer sends to POST /api/work-view/usage (WorkViewRoutes.ts) for each page it shows.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resetDocumentUsageForTests, usageReport, usageRequestBody } from './usage.ts'

test('one document sends a single open; switches are reported each time', () => {
  resetDocumentUsageForTests()
  const open = { event: 'opened' as const, view: 'work' as const }
  assert.deepEqual(usageRequestBody(open), [open])
  assert.equal(usageRequestBody(open), null)
  assert.deepEqual(usageRequestBody({ event: 'switched', view: 'rules', previousView: 'work' }), [
    { event: 'switched', view: 'rules', previousView: 'work' },
  ])
  assert.equal(usageRequestBody(null), null)
})

test('usageReport opens once and reports real page switches', () => {
  assert.deepEqual(usageReport('work', null), { event: 'opened', view: 'work' })
  assert.equal(usageReport('work', 'work'), null)
  assert.deepEqual(usageReport('rules', 'work'), { event: 'switched', view: 'rules', previousView: 'work' })
})
