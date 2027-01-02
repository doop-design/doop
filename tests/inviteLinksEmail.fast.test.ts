import { describe, expect, it } from 'vitest'
import { inviteEmailContent } from '../server/workspaces/inviteLinks.ts'

const SAMPLE_URL = 'https://design.rosstrah.ru/invite/sample-token-123'
const SAMPLE_EXPIRES = Date.UTC(2027, 0, 10)

describe('inviteEmailContent', () => {
  it('renders Russian invite email copy for admin and member roles', () => {
    const adminMail = inviteEmailContent({
      invitedByName: 'Вячеслав',
      workspaceName: 'Росстрах',
      role: 'admin',
      expiresAt: SAMPLE_EXPIRES,
      url: SAMPLE_URL,
      locale: 'ru',
    })
    expect(adminMail.html).toContain('<html lang="ru">')
    expect(adminMail.subject).toBe('Вячеслав приглашает вас в пространство «Росстрах»')
    expect(adminMail.html).toContain('Приглашение в пространство «Росстрах»')
    expect(adminMail.html).toContain('Принять приглашение')
    expect(adminMail.text).toContain('администратор')
    expect(adminMail.html).toContain('администратор')
    expect(adminMail.text).toContain(SAMPLE_URL)
    expect(adminMail.html).toContain(SAMPLE_URL)

    const memberMail = inviteEmailContent({
      invitedByName: 'Вячеслав',
      workspaceName: 'DriveDK',
      role: 'member',
      expiresAt: SAMPLE_EXPIRES,
      url: SAMPLE_URL,
      locale: 'ru',
    })
    expect(memberMail.text).toContain('участник')
    expect(memberMail.html).toContain('участник')
  })

  it('renders localized copy for en, pt-BR, and zh-CN', () => {
    const en = inviteEmailContent({
      invitedByName: 'Alex',
      workspaceName: 'Studio',
      role: 'member',
      expiresAt: SAMPLE_EXPIRES,
      url: SAMPLE_URL,
      locale: 'en',
    })
    const pt = inviteEmailContent({
      invitedByName: 'Alex',
      workspaceName: 'Studio',
      role: 'admin',
      expiresAt: SAMPLE_EXPIRES,
      url: SAMPLE_URL,
      locale: 'pt-BR',
    })
    const zh = inviteEmailContent({
      invitedByName: 'Alex',
      workspaceName: 'Studio',
      role: 'admin',
      expiresAt: SAMPLE_EXPIRES,
      url: SAMPLE_URL,
      locale: 'zh-CN',
    })

    expect(en.html).toContain('<html lang="en">')
    expect(en.html).toContain('Accept invitation')
    expect(en.text).toContain('a member')
    expect(en.text).toContain(SAMPLE_URL)
    expect(en.html).toContain(SAMPLE_URL)

    expect(pt.html).toContain('<html lang="pt-BR">')
    expect(pt.html).toContain('Aceitar convite')
    expect(pt.text).toContain('administrador')
    expect(pt.text).toContain(SAMPLE_URL)
    expect(pt.html).toContain(SAMPLE_URL)

    expect(zh.html).toContain('<html lang="zh-CN">')
    expect(zh.html).toContain('接受邀请')
    expect(zh.text).toContain('管理员')
    expect(zh.text).toContain(SAMPLE_URL)
    expect(zh.html).toContain(SAMPLE_URL)

    expect(new Set([en.subject, pt.subject, zh.subject]).size).toBe(3)
  })

  it('escapes HTML-special characters in inviter and workspace names', () => {
    const payload = '<script>alert("x")</script> & \'test\''
    const mail = inviteEmailContent({
      invitedByName: payload,
      workspaceName: payload,
      role: 'member',
      expiresAt: SAMPLE_EXPIRES,
      url: SAMPLE_URL,
      locale: 'ru',
    })

    expect(mail.html).not.toContain('<script>')
    expect(mail.html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;test&#39;')
    expect(mail.text).toContain(payload)
  })
})
