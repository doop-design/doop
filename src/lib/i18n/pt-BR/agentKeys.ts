import type { Catalog } from '..'

export const agentKeys: Catalog['agentKeys'] = {
  loadFailed: 'Não foi possível carregar suas chaves',
  createFailed: 'Não foi possível criar essa chave',
  revokeFailed: 'Não foi possível revogar essa chave',

  newKeyRow: 'Nova chave',
  creating: 'Criando…',
  createKey: 'Criar chave',
  namePlaceholder: 'O que vai usá-la, ex.: mastra-prod',
  nameAria: 'Nome da chave de agente',

  yourNewKey: 'Sua nova chave',
  copyNow: 'Copie agora. Ela não será mostrada de novo.',
  headlessConfigLabel: 'Configuração MCP para um cliente sem interface',

  revokeAria: 'Revogar {name}',
  revoke: 'Revogar',
  createdLastUsed: 'criada {created} · usada por último {used}',
  createdNeverUsed: 'criada {created} · nunca usada',
  noKeysRow: 'Nenhuma chave ainda',

  revokeConfirmTitle: 'Revogar “{name}”?',
  revokeConfirmDescription: 'Os agentes que a usam perdem o acesso na hora.',
  revokeConfirm: 'Revogar chave',

  connectedTitle: 'Agentes conectados',
  connectedLoadFailed: 'Não foi possível carregar seus agentes conectados',
  connectedDisconnectFailed: 'Não foi possível desconectar esse agente',
  connectedUsed: 'conectado {connected} · último uso {used}',
  disconnect: 'Desconectar',
  disconnectAria: 'Desconectar {name}',
  noConnectedRow: 'Nenhum conectado',
  disconnectConfirmTitle: 'Desconectar “{name}”?',
  disconnectConfirmDescription:
    'Os tokens de acesso e de atualização dele deixam de funcionar na hora. Para usá-lo de novo, conecte-o e aprove outra vez.',
  disconnectConfirm: 'Desconectar',
}
