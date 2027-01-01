import { afterEach, describe, expect, it } from 'vitest'
import { feedbackReply } from '../server/agents/agentFeedback.ts'
import { stubEnv, unstubAllEnvs } from './envStub.ts'

afterEach(() => {
  unstubAllEnvs()
})

describe('feedbackReply', () => {
  it('tells agents on the hosted service that the Doop team reads the report', () => {
    stubEnv('BETTER_AUTH_URL', 'https://doop.design')
    expect(feedbackReply('mcp')).toBe('Thanks — the Doop team reads these. Carry on with your task.')
    expect(feedbackReply('resident')).toBe('sent to the Doop team — carry on with the task')
  })

  it("points agents on any other instance at that instance's admins", () => {
    stubEnv('BETTER_AUTH_URL', 'http://localhost:4300')
    expect(feedbackReply('mcp')).toBe(
      "Saved for this instance's admins (Admin → Agent feedback). Carry on with your task.",
    )
    expect(feedbackReply('resident')).toBe(
      "saved for this instance's admins (Admin → Agent feedback) — carry on with the task",
    )
    stubEnv('BETTER_AUTH_URL', 'https://design.example.com')
    expect(feedbackReply('mcp')).toContain("this instance's admins")
  })
})
