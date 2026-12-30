/**
 * What report_issue and share_feedback answer with, which follows the deployment (#619).
 * BETTER_AUTH_URL is the signal: the deployment's own public origin, what OAuth redirects
 * and asset URLs are built on. Compare hostnames, not the raw string, so a scheme, a port
 * or a proxy's own name for the same box still matches. The reply names who reads the
 * report but never claims it stays on the box: an admin may forward it.
 */
export type FeedbackDestination = 'doop-team' | 'instance'
const DOOP_HOSTS = ['doop.design', 'www.doop.design']

export function feedbackDestination(publicOrigin: string): FeedbackDestination {
  try {
    return DOOP_HOSTS.includes(new URL(publicOrigin).hostname.toLowerCase()) ? 'doop-team' : 'instance'
  } catch {
    return 'instance'
  }
}

export function feedbackAudience(destination: FeedbackDestination): string {
  return destination === 'doop-team' ? 'the Doop team' : "this server's admins (Admin → Agent feedback)"
}

export function feedbackReply(destination: FeedbackDestination): string {
  return destination === 'doop-team'
    ? 'Thanks — the Doop team reads these. Carry on with your task.'
    : "Saved for this server's admins under Admin → Agent feedback. It does not go to the Doop team — do not tell the user it was reported to Doop. Carry on with your task."
}
