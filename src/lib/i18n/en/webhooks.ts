/** The "Webhooks" pane of /settings: registering, testing and rotating hooks. */
export const webhooks = {
  healthOff: 'off — nothing is sent',
  healthNoDeliveries: 'no deliveries yet — send a test',
  healthFailing: {
    one: '{count} failed in a row · last {when}: {error}',
    other: '{count} failed in a row · last {when}: {error}',
  },
  healthFailed: 'failed',
  healthDelivered: 'delivered {when} (HTTP {status})',

  eventCommentCreated: 'A comment is left on an element',
  eventCommentReplied: 'A reply lands in a comment thread',
  eventCommentResolved: 'A comment thread is resolved',
  eventFrameCreated: 'A frame is created',
  eventTaskCompleted: 'An agent finishes a board card',
  eventTaskFailed: 'An agent fails a board card',

  loadFailed: 'Your webhooks could not be loaded',
  createFailed: 'That webhook could not be created',
  pingAnswered: 'ping answered with HTTP {status}',
  pingFailed: 'ping failed: {error}',
  pingNoResponse: 'no response',
  testFailed: 'The test could not be sent',
  toggleFailed: 'That could not be saved',
  rotateFailed: 'The secret could not be rotated',
  removeFailed: 'That webhook could not be removed',

  newWebhookRow: 'New webhook',
  adding: 'Adding…',
  addWebhook: 'Add webhook',
  urlAria: 'Webhook URL',

  signingSecretRow: 'Signing secret',
  copyNow: 'Copy it now. It won’t be shown again.',
  signatureFormula:
    'signature = “sha256=” + HMAC-SHA256(secret, X-Doop-Timestamp + “.” + raw body). The docs have a ready-made check.',

  sendTest: 'Send test',
  rotateSecret: 'Rotate secret',
  turnOff: 'Turn off',
  turnOn: 'Turn on',
  removeAria: 'Remove webhook for {host}',
  remove: 'Remove',
  noWebhooksRow: 'No webhooks yet',

  rotateConfirmTitle: 'Rotate the secret for {host}?',
  removeConfirmTitle: 'Remove the webhook for {host}?',
  rotateConfirmDescription: 'Deliveries signed with the old secret stop verifying.',
  removeWebhook: 'Remove webhook',

  madeByAgent: 'Added by {agent} via MCP · only {canvas}',
  scopedToCanvas: 'Only {canvas}',
  canvasGone: 'a canvas that is gone',
} as const
