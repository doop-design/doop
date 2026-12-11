/** /settings: its rail, pane headings and the Appearance pane. */
export const settings = {
  sectionLabel: 'Settings',
  backToCanvases: 'Back to canvases',
  backToCanvas: 'Back to canvas',
  canvases: 'Canvases',
  canvas: 'Canvas',

  generalTitle: 'General',
  showPromptBox: 'Prompt box on Home',
  agentTitle: 'Doop Agent',
  fontsTitle: 'Fonts',
  keysTitle: 'Agent keys',
  webhooksTitle: 'Webhooks',
  accountTitle: 'Your account',
  accountTab: 'Account',
  appearanceTitle: 'Appearance',

  freeTasksLeftLabel: 'Free Doop Agent tasks left',
  meterGeminiCloud: 'Gemini cloud pilot selected — connection managed by your operator.',
  meterNoFreeTasks: 'No free tasks on this server — connect an account to use the Doop Agent.',
  meterUsedUp: 'Your free tasks are used up.',
  meterLeft: { one: '{left} of {count} free task left.', other: '{left} of {count} free tasks left.' },

  imageDescriptionsTitle: 'Image descriptions',
  imageDescriptionsRow: 'Describe with',
  imageDescriptionsAria: 'Image descriptions',
  imageDescriptionsOff: 'Off',
  imageDescriptionsAccount: 'My model',
  imageDescriptionsServer: 'Server model',
  imageDescriptionsRunsOn: 'Uses {label}',
  imageDescriptionsAccountNote: 'Your provider’s charges apply.',
  imageDescriptionsServerNote: 'Your account isn’t charged.',
  imageDescriptionsFallbackNote:
    'None of your models can see images, so this server’s model is used. Your account isn’t charged.',
  imageDescriptionsReasonOff: 'Your images aren’t described.',
  imageDescriptionsReasonTextOnly: 'No model here can see images.',
  imageDescriptionsReasonNoModel: 'No model is available.',

  themeRow: 'Theme',
  themeAria: 'Theme',
  themeSystem: 'System',
  themeLight: 'Light',
  themeDark: 'Dark',

  languageRow: 'Language',
  languageAria: 'Language',

  panelsRow: 'Canvas panels',
  panelsAria: 'Canvas panels',
  panelsFloating: 'Floating',
  panelsDocked: 'Docked',
} as const
