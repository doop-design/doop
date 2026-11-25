import { env } from './env.ts'

const { hostname } = new URL(env.BETTER_AUTH_URL)
const hostedByDoop = hostname === 'doop.design' || hostname === 'www.doop.design'

export const FEEDBACK_RECIPIENT = hostedByDoop ? 'the Doop team' : "this instance's admins"
export const FEEDBACK_RECEIPT = hostedByDoop
  ? 'Thanks — the Doop team reads these. Carry on with your task.'
  : "Saved for this instance's admins (Admin → Agent feedback). Carry on with your task."
