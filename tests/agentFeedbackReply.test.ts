import { describe, expect, it } from 'vitest'
import { feedbackAudience, feedbackDestination, feedbackReply } from '../shared/agentFeedbackReply.ts'
import { guideFor } from '../server/agents/guide.ts'

describe('feedbackDestination', () => {
  it('is the hosted team only on the hosted origins', () => {
    expect(feedbackDestination('https://doop.design')).toBe('doop-team')
    expect(feedbackDestination('https://www.doop.design/')).toBe('doop-team')
    expect(feedbackDestination('https://DOOP.design')).toBe('doop-team')
  })

  it('is this instance everywhere else', () => {
    for (const origin of [
      'https://doop.example.com',
      'https://staging.doop.design',
      'http://localhost:4300',
      'http://127.0.0.1:4400',
      'https://my-design-tool.internal',
    ])
      expect(feedbackDestination(origin), origin).toBe('instance')
  })

  it('treats an origin it cannot parse as this instance, not the hosted team', () => {
    expect(feedbackDestination('')).toBe('instance')
    expect(feedbackDestination('not a url')).toBe('instance')
  })
})

describe('feedbackReply', () => {
  it('promises the Doop team on the hosted service', () => {
    const reply = feedbackReply('doop-team')
    expect(reply).toMatch(/Doop team reads these/)
    expect(reply).toBe('Thanks — the Doop team reads these. Carry on with your task.')
  })

  it('names the real destination, and forbids the false claim, on an instance', () => {
    const reply = feedbackReply('instance')
    expect(reply).toMatch(/Admin → Agent feedback/)
    expect(reply).toMatch(/It does not go to the Doop team/)
    expect(reply).toMatch(/do not tell the user it was reported to Doop/)
    expect(reply).not.toMatch(/the Doop team reads these/)
  })
})

describe('the guide follows the same destination', () => {
  it('says the reports reach the Doop team on the hosted service', () => {
    expect(guideFor('doop-instructions')).toMatch(/Two tools reach the Doop team/)
  })

  it('says where they actually go elsewhere, and never claims the Doop team', () => {
    const guide = guideFor('doop-instructions', [], 'instance')
    expect(guide).toMatch(/this server's admins/)
    expect(guide).toMatch(/do not reach the Doop team's own queue/)
    expect(guide).not.toMatch(/Two tools reach the Doop team/)
  })
})

describe('the tool descriptions name the same audience', () => {
  it('says the Doop team on the hosted service, and this server elsewhere', () => {
    expect(feedbackAudience('doop-team')).toBe('the Doop team')
    expect(feedbackAudience('instance')).toBe("this server's admins (Admin → Agent feedback)")
  })
})
