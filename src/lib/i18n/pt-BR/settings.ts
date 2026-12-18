import type { Catalog } from '..'

export const settings: Catalog['settings'] = {
  sectionLabel: 'Configurações',
  backToCanvases: 'Voltar aos canvases',
  backToCanvas: 'Voltar ao canvas',
  canvases: 'Canvases',
  canvas: 'Canvas',

  generalTitle: 'Geral',
  showPromptBox: 'Caixa de prompt na Home',
  agentTitle: 'Doop Agent',
  fontsTitle: 'Fontes',
  keysTitle: 'Chaves de agente',
  webhooksTitle: 'Webhooks',
  accountTitle: 'Sua conta',
  accountTab: 'Conta',
  appearanceTitle: 'Aparência',

  freeTasksLeftLabel: 'Tarefas gratuitas restantes do Doop Agent',
  meterGeminiCloud: 'Piloto do Gemini na nuvem selecionado — conexão gerenciada pelo seu operador.',
  meterNoFreeTasks: 'Este servidor não oferece tarefas gratuitas — conecte uma conta para usar o Doop Agent.',
  meterUsedUp: 'Suas tarefas gratuitas acabaram.',
  meterLeft: {
    one: '{left} de {count} tarefa gratuita restante.',
    other: '{left} de {count} tarefas gratuitas restantes.',
  },

  imageDescriptionsTitle: 'Descrições de imagens',
  imageDescriptionsRow: 'Descrever com',
  imageDescriptionsAria: 'Descrições de imagens',
  imageDescriptionsOff: 'Desligado',
  imageDescriptionsAccount: 'Meu modelo',
  imageDescriptionsServer: 'Modelo do servidor',
  imageDescriptionsRunsOn: 'Usa {label}',
  imageDescriptionsAccountNote: 'Aplicam-se as cobranças do seu provedor.',
  imageDescriptionsServerNote: 'Sua conta não é cobrada.',
  imageDescriptionsFallbackNote:
    'Nenhum dos seus modelos enxerga imagens, então o modelo deste servidor é usado. Sua conta não é cobrada.',
  imageDescriptionsReasonOff: 'Suas imagens não são descritas.',
  imageDescriptionsReasonTextOnly: 'Nenhum modelo aqui enxerga imagens.',
  imageDescriptionsReasonNoModel: 'Nenhum modelo disponível.',

  themeRow: 'Tema',
  themeAria: 'Tema',
  themeSystem: 'Sistema',
  themeLight: 'Claro',
  themeDark: 'Escuro',

  languageRow: 'Idioma',
  languageAria: 'Idioma',

  panelsRow: 'Painéis do canvas',
  panelsAria: 'Painéis do canvas',
  panelsFloating: 'Flutuantes',
  panelsDocked: 'Fixos',
}
